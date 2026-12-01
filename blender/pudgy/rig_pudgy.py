"""
Rig and animate Pengwu, then export the web model.

    blender -b blender/pudgy/pudgy.blend --python blender/pudgy/rig_pudgy.py -- \
        --out public/pengwu/pengwu.glb [--blend pudgy_rigged.blend] \
        [--preview /tmp/previews [--clips Walk,Wave]]

pudgy.blend stays the untouched source mesh. This script replaces its
flippers (bumps fused to the body, which can't move like arms) with new arms
that grow out of the shoulders (see arms.py), adds a small skeleton (body,
head, shoulders, arms, hands, feet, eyelids), skins the mesh with weights
measured from its shape, bakes the clips authored in clips.py, pads the
texture (see texture.py) and exports a single GLB. Re-run it after editing
the mesh or any clip.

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

import bpy
import numpy as np
from mathutils import Euler, Quaternion, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import clips  # noqa: E402
from arms import remodel_arms  # noqa: E402
from texture import pad_texture  # noqa: E402

FPS = 30
# The neck: skin turns with the head from NECK[0] up, fully by NECK[1]. Kept
# above the shoulders, so turning the head doesn't slide the skin over the
# arms' roots.
NECK = (0.08, 0.36)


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


def build_rig(mesh_obj, limbs):
    """`limbs` is remodel_arms()'s {"L"/"R": Arm}."""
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
        # Each arm bends out of the shoulder in two halves (the shoulder bone
        # turns half as far as the arm, both about the same point) and curls
        # at the wrist, for waves, scratches and hands on hips.
        limb = limbs[side]
        bone(f"shoulder.{side}", limb.pivot, limb.bent, "body")
        bone(f"flipper.{side}", limb.pivot, limb.wrist, f"shoulder.{side}")
        bone(f"hand.{side}", limb.wrist, limb.tip, f"flipper.{side}").use_connect = True
        f = feet[side]
        bone(f"foot.{side}", (f.x, f.y + 0.1, -0.84), (f.x, f.y - 0.15, -0.9), "root")
        centre, _ = eyes[side]
        bone(f"eye.{side}", centre, centre + Vector((0, -0.06, 0)), "head")
    bpy.ops.object.mode_set(mode="OBJECT")

    # Weights, measured from the mesh (see the masks in the docstrings).
    x, y, z = co[:, 0], co[:, 1], co[:, 2]
    ax = np.abs(x)
    # Arms: the new geometry from remodel_arms(), by side and by distance
    # along the arm.
    arm_side = np.zeros(len(mesh.vertices), dtype=np.int32)
    mesh.attributes["arm"].data.foreach_get("value", arm_side)
    arm_t = np.zeros(len(mesh.vertices), dtype=np.float32)
    mesh.attributes["arm_t"].data.foreach_get("value", arm_t)
    # Feet: the slabs under the body.
    foot = (1 - smoothstep(-0.9, -0.8, z)) * smoothstep(0.03, 0.12, ax)
    # Head: everything above the neck.
    head = smoothstep(*NECK, z)
    weights = {}
    for side, sign in (("L", 1), ("R", -1)):
        on_arm = (arm_side == sign).astype(np.float32)
        limb = limbs[side]
        # The top turns with the shoulder (half as far), the rest with the
        # arm; the hand's share ramps in after that.
        own = smoothstep(*limb.bend, arm_t)
        hand = smoothstep(*limb.ramp, arm_t)
        weights[f"shoulder.{side}"] = on_arm * (1 - own)
        weights[f"flipper.{side}"] = on_arm * own * (1 - hand)
        weights[f"hand.{side}"] = on_arm * hand
        weights[f"foot.{side}"] = foot * (co[:, 0] * sign > 0)
    rest = 1 - (arm_side != 0) - foot
    for side, sign in (("L", 1), ("R", -1)):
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
    for name in ("arm", "arm_t"):
        mesh.attributes.remove(mesh.attributes[name])

    mesh_obj.parent = arm
    mod = mesh_obj.modifiers.new("Armature", "ARMATURE")
    mod.object = arm
    return arm


# --------------------------------------------------------------------------
# Clips
# --------------------------------------------------------------------------


def pose(pb, rot=None, loc=None, scale=None):
    """Set a pose bone using armature axes (see module docstring). `rot` is
    Euler degrees or a Quaternion."""
    rest = pb.bone.matrix_local.to_3x3()
    inv = rest.inverted()
    pb.rotation_mode = "QUATERNION"
    if isinstance(rot, Quaternion):
        r = rot.to_matrix()
    else:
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
                kw = to_pose(bone, values)
                if bone.startswith("flipper."):
                    # The shoulder turns half way and the arm, its child,
                    # the other half, so the arm's turn is as authored and
                    # the skin between bends round in two steps.
                    turn = Euler([math.radians(a) for a in kw.pop("rot")], "XYZ").to_quaternion()
                    half = Quaternion().slerp(turn, 0.5)
                    key(arm.pose.bones["shoulder" + bone[len("flipper") :]], f, rot=half, turn_only=True)
                    key(arm.pose.bones[bone], f, rot=half, **kw)
                else:
                    key(arm.pose.bones[bone], f, **kw)
        for fc in action_fcurves(action):
            for kp in fc.keyframe_points:
                kp.interpolation = "LINEAR"
    arm.animation_data.action = None
    for pb in arm.pose.bones:
        pose(pb)


def key(pb, frame, turn_only=False, **kw):
    pose(pb, **kw)
    pb.keyframe_insert("rotation_quaternion", frame=frame)
    if not turn_only:
        pb.keyframe_insert("location", frame=frame)
        pb.keyframe_insert("scale", frame=frame)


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
    image = next(n.image for n in mesh_obj.data.materials[0].node_tree.nodes if n.type == "TEX_IMAGE")
    limbs = remodel_arms(mesh_obj, image)
    arm = build_rig(mesh_obj, limbs)
    bake_clips(arm)
    # After the rig has read the eyes off the texture.
    pad_texture(mesh_obj.data, image)
    export(arm, mesh_obj, Path(args.out).resolve())
    if args.blend:
        bpy.ops.wm.save_as_mainfile(filepath=str(Path(args.blend).resolve()), copy=True)
    if args.preview:
        render_previews(arm, args.preview, args.clips and args.clips.split(","))
    print("RIG-DONE", args.out)


if __name__ == "__main__":
    main()
