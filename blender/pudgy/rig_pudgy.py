"""
Rig and animate Pengwu, then export the web model.

    blender -b blender/pudgy/pudgy.blend --python blender/pudgy/rig_pudgy.py -- \
        --out public/pengwu/pengwu.glb [--blend pudgy_rigged.blend] \
        [--preview /tmp/previews [--clips Walk,Wave]]

pudgy.blend stays the untouched source mesh. This script cuts the
flippers free of the body (they're fused along their length, which webs
the skin when an arm lifts), adds a small skeleton (body, head, arms,
hands, feet, eyelids), skins the mesh with weights
measured from its shape, bakes the clips authored in clips.py and exports a
single GLB. Re-run it after editing the mesh or any clip.

--preview renders each clip (Workbench) to <dir>/<Clip>/NNNN.png for review,
e.g. `ffmpeg -framerate 30 -i Walk/%04d.png walk.mp4`.

Axes (Blender): the penguin faces -Y, up is +Z, its left is +X.
Rotations are in degrees about those armature axes:
  +X leans forward, +Y leans to its left, +Z turns to its left.
"""

import argparse
import math
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import clips  # noqa: E402

FPS = 30


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--out", required=True)
    p.add_argument("--blend")
    p.add_argument("--preview")
    p.add_argument("--clips", help="comma-separated clips to preview (default: all)")
    return p.parse_args(argv)


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


# --------------------------------------------------------------------------
# Measuring the mesh
# --------------------------------------------------------------------------


def find_eyes(mesh_obj):
    """Locate the two painted eyes: dark blobs at the top of the texture,
    mapped back to the mesh through the UVs."""
    mat = mesh_obj.data.materials[0]
    image = next(n.image for n in mat.node_tree.nodes if n.type == "TEX_IMAGE")
    w, h = image.size
    px = np.array(image.pixels[:], dtype=np.float32).reshape(h, w, image.channels)
    dark = px[..., :3].sum(-1) < 0.6
    dark[: int(h * 0.85)] = False  # eyes sit in the top strip of the atlas
    ys, xs = np.nonzero(dark)
    order = np.argsort(xs)
    xs, ys = xs[order], ys[order]
    split = int(np.argmax(np.diff(xs))) + 1
    blobs = [(xs[:split], ys[:split]), (xs[split:], ys[split:])]

    mesh = mesh_obj.data
    uv = np.zeros(len(mesh.loops) * 2, dtype=np.float32)
    mesh.uv_layers.active.data.foreach_get("uv", uv)
    uv = uv.reshape(-1, 2)
    loop_vert = np.zeros(len(mesh.loops), dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", loop_vert)
    co = np.zeros(len(mesh.vertices) * 3, dtype=np.float32)
    mesh.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)

    eyes = []
    for bx, by in blobs:
        cx, cy = bx.mean(), by.mean()
        rx = (bx.max() - bx.min()) / 2 + 2
        ry = (by.max() - by.min()) / 2 + 2
        lx, ly = uv[:, 0] * w, uv[:, 1] * h
        inside = ((lx - cx) / rx) ** 2 + ((ly - cy) / ry) ** 2 <= 1
        verts = np.unique(loop_vert[inside])
        pts = co[verts]
        centre = pts.mean(0)
        radius = float(np.linalg.norm(pts - centre, axis=1).max())
        eyes.append((Vector(centre.tolist()), radius))
    eyes.sort(key=lambda e: e[0].x)  # right (-X) first, then left
    return {"R": eyes[0], "L": eyes[1]}


def foot_centres(co):
    feet = {}
    for side, sign in (("L", 1), ("R", -1)):
        m = (co[:, 2] < -0.84) & (co[:, 0] * sign > 0.06)
        feet[side] = Vector(co[m].mean(0).tolist())
    return feet


# --------------------------------------------------------------------------
# Skeleton and skin
# --------------------------------------------------------------------------


WRIST = 0.45  # where the hand starts, as a fraction of the flipper


def flipper_line(sign):
    """Shoulder and tip of a flipper, measured from the mesh. The shoulder
    sits at the top of the fin's root, so the arm swings away from the body
    rather than pivoting around its middle."""
    return Vector((0.45 * sign, 0, 0.07)), Vector((0.66 * sign, 0, -0.32))


# Where each flipper meets the body (left side; mirrored for the right): the
# fin is fused along this line from the shoulder down, and the body's side
# bulges outwards as it goes, so the cut follows it at a slant.
FIN_ROOT = (Vector((0.43, 0, 0.12)), Vector((0.535, 0, -0.40)))


def free_flippers(mesh_obj):
    """Cut each flipper away from the body along its root and cap both
    openings, so it moves like an arm instead of dragging a web of skin.
    Marks the flipper's vertices in an int attribute "fin" (+1 left, -1
    right) for the weights."""
    bm = bmesh.new()
    bm.from_mesh(mesh_obj.data)
    uv = bm.loops.layers.uv.active
    fin_layer = bm.verts.layers.int.new("fin")
    seams = []
    for sign in (1, -1):
        top, bottom = (Vector((p.x * sign, p.y, p.z)) for p in FIN_ROOT)
        d = bottom - top
        normal = Vector((-d.z, 0, d.x)).normalized()
        if normal.x * sign < 0:
            normal = -normal

        def near(co, sign=sign):
            return abs(co.y) < 0.2 and -0.42 < co.z < 0.16 and co.x * sign > 0.3

        def outside(co, top=top, normal=normal):
            return (co - top).dot(normal) > 0

        faces = [f for f in bm.faces if all(near(v.co) for v in f.verts)]
        geom = faces + list({e for f in faces for e in f.edges}) + list({v for f in faces for v in f.verts})
        bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-6, plane_co=top, plane_no=normal)
        # The fin: faces beyond the cut, connected to its outermost face.
        start = max(bm.faces, key=lambda f: f.calc_center_median().x * sign)
        fin, stack = {start}, [start]
        while stack:
            for e in stack.pop().edges:
                for g in e.link_faces:
                    c = g.calc_center_median()
                    if g not in fin and outside(c) and near(c):
                        fin.add(g)
                        stack.append(g)
        seam = [e for e in {e for f in fin for e in f.edges} if any(g not in fin for g in e.link_faces)]
        seams += bmesh.ops.split_edges(bm, edges=seam)["edges"]
        for f in fin:
            for v in f.verts:
                v[fin_layer] = sign
        print(f"fin {sign:+d}: {len(fin)} faces freed")
    # Cap the openings on the body and on each flipper in plain body blue,
    # taken from the middle of his back (averaging the edge UVs would smear
    # texels from all over the atlas across the cap).
    back = max(bm.verts, key=lambda v: v.co.y - abs(v.co.z + 0.2) - abs(v.co.x))
    blue = back.link_loops[0][uv].uv.copy()
    holes = [e for e in set(seams) if e.is_valid and e.is_boundary]
    caps = bmesh.ops.holes_fill(bm, edges=holes, sides=0)["faces"]
    for f in caps:
        for loop in f.loops:
            loop[uv].uv = blue
    # The body's openings get a slight dome (a centre point pushed outwards)
    # so the underarm rounds off. The arm's own cut is a long, thin loop that
    # a dome would crumple, so it gets a clean flat fill, flat shaded like
    # the inside of a flipper.
    bm.normal_update()
    body_caps = [f for f in caps if all(v[fin_layer] == 0 for v in f.verts)]
    arm_caps = [f for f in caps if f not in set(body_caps)]
    domes = [(f.calc_center_median(), f.normal.copy()) for f in body_caps]
    poked = bmesh.ops.poke(bm, faces=body_caps)
    for centre in poked["verts"]:
        ring = [e.other_vert(centre).co for e in centre.link_edges]
        radius = sum((c - centre.co).length for c in ring) / len(ring)
        normal = min(domes, key=lambda d: (d[0] - centre.co).length)[1]
        centre.co += normal * radius * 0.35
    for f in poked["faces"]:
        f.smooth = True
        for loop in f.loops:
            loop[uv].uv = blue
    flat = bmesh.ops.triangulate(bm, faces=arm_caps, quad_method="BEAUTY", ngon_method="BEAUTY")["faces"]
    for f in flat:
        f.smooth = False
    bm.to_mesh(mesh_obj.data)
    bm.free()
    mesh_obj.data.update()


def build_rig(mesh_obj):
    mesh = mesh_obj.data
    co = np.zeros(len(mesh.vertices) * 3, dtype=np.float32)
    mesh.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    eyes = find_eyes(mesh_obj)
    feet = foot_centres(co)
    print("eyes", {k: (tuple(round(c, 3) for c in v[0]), round(v[1], 3)) for k, v in eyes.items()})
    print("feet", {k: tuple(round(c, 3) for c in v) for k, v in feet.items()})

    arm_data = bpy.data.armatures.new("pengwu_rig")
    arm = bpy.data.objects.new("pengwu_rig", arm_data)
    bpy.context.scene.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm_data.edit_bones

    def bone(name, head, tail, parent=None, deform=True):
        b = eb.new(name)
        b.head, b.tail = Vector(head), Vector(tail)
        b.roll = 0
        b.use_deform = deform
        if parent:
            b.parent = eb[parent]
        return b

    # Root and body pivot at the soles so leans and squashes stay grounded.
    bone("root", (0, 0, -0.95), (0, 0, -0.55), deform=False)
    bone("body", (0, 0, -0.95), (0, 0, 0.12), "root")
    bone("head", (0, 0, 0.12), (0, 0, 0.95), "body")
    for side, sign in (("L", 1), ("R", -1)):
        # Each flipper is an arm with a hand (its outer half), so it can bend
        # at the wrist for waves, scratches and hands on hips.
        shoulder, tip = flipper_line(sign)
        wrist = shoulder.lerp(tip, WRIST)
        bone(f"flipper.{side}", shoulder, wrist, "body")
        bone(f"hand.{side}", wrist, tip, f"flipper.{side}").use_connect = True
        f = feet[side]
        bone(f"foot.{side}", (f.x, f.y + 0.1, -0.84), (f.x, f.y - 0.15, -0.9), "root")
        centre, _ = eyes[side]
        bone(f"eye.{side}", centre, centre + Vector((0, -0.06, 0)), "head")
    bpy.ops.object.mode_set(mode="OBJECT")

    # Weights, measured from the mesh (see the masks in the docstrings).
    x, y, z = co[:, 0], co[:, 1], co[:, 2]
    ax = np.abs(x)
    # Flippers: the pieces free_flippers() cut loose, rigid to the arm.
    fin = np.zeros(len(mesh.vertices), dtype=np.int32)
    mesh.attributes["fin"].data.foreach_get("value", fin)
    flip = (fin != 0).astype(np.float32)
    # Feet: the slabs under the body.
    foot = (1 - smoothstep(-0.9, -0.8, z)) * smoothstep(0.03, 0.12, ax)
    # Head: everything above a soft neck.
    head = smoothstep(-0.05, 0.3, z)
    weights = {}
    rest = 1 - flip - foot
    for side, sign in (("L", 1), ("R", -1)):
        on_side = (fin == sign).astype(np.float32)
        # How far along the flipper each vertex is, shoulder 0 to tip 1.
        shoulder, tip = flipper_line(sign)
        axis = np.array(tip - shoulder)
        along = ((co - np.array(shoulder)) @ axis) / (axis @ axis)
        hand = smoothstep(WRIST - 0.12, WRIST + 0.15, along)
        weights[f"flipper.{side}"] = flip * on_side * (1 - hand)
        weights[f"hand.{side}"] = flip * on_side * hand
        weights[f"foot.{side}"] = foot * on_side
        centre, radius = eyes[side]
        d = np.linalg.norm(co - np.array(centre), axis=1)
        weights[f"eye.{side}"] = rest * head * (1 - smoothstep(radius * 0.9, radius * 1.9, d))
    eye_total = weights["eye.L"] + weights["eye.R"]
    weights["head"] = rest * head - eye_total
    weights["body"] = rest * (1 - head)

    for name, w in weights.items():
        group = mesh_obj.vertex_groups.new(name=name)
        for i in np.nonzero(w > 1e-4)[0]:
            group.add([int(i)], float(w[i]), "REPLACE")

    mesh_obj.parent = arm
    mod = mesh_obj.modifiers.new("Armature", "ARMATURE")
    mod.object = arm
    return arm


# --------------------------------------------------------------------------
# Clips
# --------------------------------------------------------------------------


def pose(pb, rot=None, loc=None, scale=None):
    """Set a pose bone using armature axes (see module docstring)."""
    rest = pb.bone.matrix_local.to_3x3()
    inv = rest.inverted()
    pb.rotation_mode = "QUATERNION"
    r = Euler([math.radians(a) for a in (rot or (0, 0, 0))], "XYZ").to_matrix()
    pb.rotation_quaternion = (inv @ r @ rest).to_quaternion()
    pb.location = inv @ Vector(loc or (0, 0, 0))
    s = scale or (1, 1, 1)
    local = [1.0, 1.0, 1.0]
    for i in range(3):
        axis = rest.col[i]
        local[i] = s[max(range(3), key=lambda k: abs(axis[k]))]
    pb.scale = local


def to_pose(bone, v):
    """Channel values from clips.py -> pose() arguments for this bone."""
    rot = [v.get("rx", 0.0), v.get("ry", 0.0), v.get("rz", 0.0)]
    if bone.startswith(("flipper.", "hand.")):
        sign = 1 if bone.endswith(".L") else -1
        rot[0] -= v.get("fwd", 0.0)  # tip forwards
        rot[1] -= v.get("out", 0.0) * sign  # away from the body, and up
        rot[2] -= v.get("swing", 0.0) * sign  # tip in towards the middle
    loc = (v.get("lx", 0.0), v.get("ly", 0.0), v.get("lz", 0.0))
    sq = v.get("sq", 0.0)
    scale = (1 - sq * 0.5, 1 - sq * 0.5, 1 + sq)
    if bone.startswith("eye."):
        # Eyelids "close" by squashing the painted eye flat.
        scale = (1, 1, 1 - 0.88 * v.get("lid", 0.0))
    return dict(rot=rot, loc=loc, scale=scale)


def bake_clips(arm):
    arm.animation_data_create()
    for clip in clips.CLIPS:
        action = bpy.data.actions.new(clip.name)
        action.use_fake_user = True
        arm.animation_data.action = action
        frames = round(clip.length * FPS)
        for f in range(frames + 1):
            for bone, values in clip.sample(f / FPS).items():
                pb = arm.pose.bones[bone]
                pose(pb, **to_pose(bone, values))
                pb.keyframe_insert("rotation_quaternion", frame=f)
                pb.keyframe_insert("location", frame=f)
                pb.keyframe_insert("scale", frame=f)
        for fc in action_fcurves(action):
            for kp in fc.keyframe_points:
                kp.interpolation = "LINEAR"
    arm.animation_data.action = None
    for pb in arm.pose.bones:
        pose(pb)


def action_fcurves(action):
    # Blender 4.4+ keeps F-curves in layers/strips/channelbags.
    if hasattr(action, "layers") and action.layers:
        for layer in action.layers:
            for strip in layer.strips:
                for bag in strip.channelbags:
                    yield from bag.fcurves
    else:
        yield from action.fcurves


# --------------------------------------------------------------------------
# Output
# --------------------------------------------------------------------------


def export(arm, mesh_obj, out):
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    mesh_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.context.scene.render.fps = FPS
    bpy.ops.export_scene.gltf(
        filepath=str(out),
        export_format="GLB",
        use_selection=True,
        export_animations=True,
        export_animation_mode="ACTIONS",
        # Keys are already per-frame; sampling would bake every bone into
        # every clip and stop clips layering (e.g. blinks over idle).
        export_force_sampling=False,
        export_optimize_animation_size=False,
        export_skins=True,
        export_def_bones=False,
        export_vertex_color="NONE",
        export_morph=False,
        export_yup=True,
    )


def render_previews(arm, out_dir, only=None):
    """Render every clip to PNG frames (Workbench, textured) for review:
    <out_dir>/<Clip>/0000.png ... Join them into videos with ffmpeg."""
    out_dir = Path(out_dir)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    shading = scene.display.shading
    shading.light = "STUDIO"
    shading.color_type = "TEXTURE"
    shading.show_shadows = True
    scene.render.resolution_x, scene.render.resolution_y = 360, 360
    scene.render.fps = FPS
    cam_data = bpy.data.cameras.new("preview")
    cam = bpy.data.objects.new("preview", cam_data)
    scene.collection.objects.link(cam)
    # Three-quarters from the front and above, like the site's camera.
    cam.location = (1.9, -4.2, 1.6)
    cam.rotation_euler = (math.radians(74), 0, math.radians(24))
    cam_data.lens = 42
    scene.camera = cam
    # A floor for grounding.
    bpy.ops.mesh.primitive_plane_add(size=6, location=(0, 0, -0.95))
    for clip in clips.CLIPS:
        if only and clip.name not in only:
            continue
        arm.animation_data.action = bpy.data.actions[clip.name]
        for pb in arm.pose.bones:
            pose(pb)
        folder = out_dir / clip.name
        folder.mkdir(parents=True, exist_ok=True)
        for f in range(round(clip.length * FPS) + 1):
            scene.frame_set(f)
            scene.render.filepath = str(folder / f"{f:04d}.png")
            bpy.ops.render.render(write_still=True)
    arm.animation_data.action = None


def main():
    args = parse_args()
    mesh_obj = bpy.data.objects["pudgy"]
    for o in list(bpy.data.objects):
        if o is not mesh_obj:
            bpy.data.objects.remove(o)
    free_flippers(mesh_obj)
    arm = build_rig(mesh_obj)
    bake_clips(arm)
    export(arm, mesh_obj, Path(args.out).resolve())
    if args.blend:
        bpy.ops.wm.save_as_mainfile(filepath=str(Path(args.blend).resolve()), copy=True)
    if args.preview:
        render_previews(arm, args.preview, args.clips and args.clips.split(","))
    print("RIG-DONE", args.out)


main()
