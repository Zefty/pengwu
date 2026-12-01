"""
Rig and animate Pengwu, then export the web model.

    blender -b blender/pudgy/pudgy.blend --python blender/pudgy/rig_pudgy.py -- \
        --out public/pengwu/pengwu.glb [--blend blender/pudgy/pudgy_rigged.blend] \
        [--preview /tmp/previews]

pudgy.blend stays the untouched source mesh. This script adds a small
skeleton (body, head, flippers, feet, eyelids), skins the mesh with weights
measured from its shape, authors every animation clip as a function of time,
and exports a single GLB. Re-run it after editing the mesh or any clip.

Axes (Blender): the penguin faces -Y, up is +Z, its left is +X.
Rotations below are in degrees about those armature axes:
  +X leans forward, +Y leans to its left, +Z turns to its left.
"""

import argparse
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Euler, Vector

FPS = 30


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--out", required=True)
    p.add_argument("--blend")
    p.add_argument("--preview")
    return p.parse_args(argv)


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def ease(t):
    """Smooth 0..1 for t in 0..1."""
    t = min(max(t, 0.0), 1.0)
    return t * t * (3 - 2 * t)


def ramp(t, a, b):
    """0 before a, eases to 1 by b."""
    return ease((t - a) / (b - a)) if b > a else float(t >= a)


def window(t, a, b, c, d):
    """Eases 0→1 over [a, b], holds, then 1→0 over [c, d]."""
    return ramp(t, a, b) * (1 - ramp(t, c, d))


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
        bone(f"flipper.{side}", (0.47 * sign, 0, 0.04), (0.66 * sign, 0, -0.32), "body")
        f = feet[side]
        bone(f"foot.{side}", (f.x, f.y + 0.1, -0.84), (f.x, f.y - 0.15, -0.9), "root")
        centre, _ = eyes[side]
        bone(f"eye.{side}", centre, centre + Vector((0, -0.06, 0)), "head")
    bpy.ops.object.mode_set(mode="OBJECT")

    # Weights, measured from the mesh (see the masks in the docstrings).
    x, y, z = co[:, 0], co[:, 1], co[:, 2]
    ax = np.abs(x)
    # Flippers: thin plates on each side, from the shoulder down.
    flip = smoothstep(0.49, 0.58, ax) * (1 - smoothstep(0.14, 0.22, np.abs(y))) * (1 - smoothstep(0.06, 0.14, z))
    # Feet: the slabs under the body.
    foot = (1 - smoothstep(-0.9, -0.8, z)) * smoothstep(0.03, 0.12, ax)
    # Head: everything above a soft neck.
    head = smoothstep(-0.05, 0.3, z)
    weights = {}
    rest = 1 - flip - foot
    for side, sign in (("L", 1), ("R", -1)):
        on_side = (x * sign > 0).astype(np.float32)
        weights[f"flipper.{side}"] = flip * on_side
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


def flap(side, out=0.0, forward=0.0):
    """Flipper rotation: `out` swings it away from the body and up,
    `forward` swings the tip forwards."""
    sign = 1 if side == "L" else -1
    return (-forward, -out * sign, 0)


def squash(s):
    """Volume-ish preserving squash (s < 0) and stretch (s > 0)."""
    return (1 - s * 0.5, 1 - s * 0.5, 1 + s)


def clip_idle(t):
    # 4 s loop: two slow breaths, a lazy flipper sway, a little head tilt.
    b = math.sin(t / 4 * 2 * math.pi * 2)
    sway = math.sin(t / 4 * 2 * math.pi)
    return {
        "body": dict(scale=squash(0.018 * b)),
        "head": dict(rot=(1.5 * b, 3 * sway, 0)),
        "flipper.L": dict(rot=flap("L", 5 + 4 * sway)),
        "flipper.R": dict(rot=flap("R", 5 - 4 * sway)),
    }


WALK_CYCLE = 20 / FPS  # two steps


def clip_walk(t):
    p = t / WALK_CYCLE * 2 * math.pi
    s = math.sin(p)  # > 0: leaning on the left foot, right foot up
    lift_r = max(0.0, s)
    lift_l = max(0.0, -s)
    return {
        "body": dict(rot=(5, 9 * s, 0), loc=(0, 0, 0.03 * abs(s))),
        "head": dict(rot=(-3, -5 * s, 0)),
        "flipper.L": dict(rot=flap("L", 24 + 8 * s, -12 * s)),
        "flipper.R": dict(rot=flap("R", 24 - 8 * s, 12 * s)),
        "foot.R": dict(rot=(-14 * lift_r, 0, 0), loc=(0, -0.04 * lift_r, 0.09 * lift_r)),
        "foot.L": dict(rot=(-14 * lift_l, 0, 0), loc=(0, -0.04 * lift_l, 0.09 * lift_l)),
    }


def clip_wave(t):
    # Raises its right flipper and waves hello.
    up = window(t, 0.0, 0.28, 1.25, 1.6)
    wag = math.sin((t - 0.28) * 2 * math.pi * 2.2) if 0.28 < t < 1.25 else 0
    return {
        "flipper.R": dict(rot=flap("R", 115 * up + 18 * wag * up, 10 * up)),
        "flipper.L": dict(rot=flap("L", 8 * up)),
        "head": dict(rot=(0, -9 * up, -6 * up)),
        "body": dict(rot=(0, 4 * up, 0)),
    }


def clip_flap(t):
    # Excited flapping with little bounces.
    env = window(t, 0.0, 0.12, 0.85, 1.1)
    beat = abs(math.sin(t * math.pi * 2 * 2.6))
    return {
        "flipper.L": dict(rot=flap("L", (15 + 60 * beat) * env)),
        "flipper.R": dict(rot=flap("R", (15 + 60 * beat) * env)),
        "body": dict(scale=squash(0.04 * beat * env), loc=(0, 0, 0.02 * beat * env)),
        "head": dict(rot=(-6 * env, 0, 0)),
    }


def clip_look(t):
    # Looks to its left, then right, curious head tilts on the way.
    left = window(t, 0.15, 0.55, 1.2, 1.55)
    right = window(t, 1.55, 1.95, 2.6, 3.0)
    turn = 55 * left - 55 * right
    tilt = 8 * left - 8 * right
    return {
        "head": dict(rot=(-4 * (left + right), tilt, turn)),
        "body": dict(rot=(0, 0, turn * 0.15)),
        "flipper.L": dict(rot=flap("L", 6 * right)),
        "flipper.R": dict(rot=flap("R", 6 * left)),
    }


def clip_blink(t):
    # Eyelids "close" by squashing the painted eyes flat.
    shut = window(t, 0.0, 0.07, 0.1, 0.2)
    return {
        "eye.L": dict(scale=(1, 1, 1 - 0.88 * shut)),
        "eye.R": dict(scale=(1, 1, 1 - 0.88 * shut)),
    }


# Matches the code's hop: 0.14 s crouch, 0.55 s in the air, 0.5 s settle.
HOP_CROUCH, HOP_AIR, HOP_SETTLE = 0.14, 0.55, 0.5


def clip_hop(t):
    land = HOP_CROUCH + HOP_AIR
    crouch = ramp(t, 0, HOP_CROUCH) * (1 - ramp(t, HOP_CROUCH, HOP_CROUCH + 0.08))
    stretch = ramp(t, HOP_CROUCH, HOP_CROUCH + 0.06) * (1 - ramp(t, HOP_CROUCH + 0.06, HOP_CROUCH + 0.3))
    k = (t - land) / HOP_SETTLE
    settle = math.exp(-5 * k) * math.cos(k * 16) if t >= land else 0
    air = window(t, HOP_CROUCH, HOP_CROUCH + 0.12, land - 0.1, land + 0.05)
    return {
        "body": dict(scale=squash(-0.18 * crouch + 0.14 * stretch - 0.16 * settle)),
        "flipper.L": dict(rot=flap("L", -6 * crouch + 78 * air + 20 * settle)),
        "flipper.R": dict(rot=flap("R", -6 * crouch + 78 * air + 20 * settle)),
        "foot.L": dict(rot=(25 * air, 0, 0), loc=(0, 0, 0.05 * air)),
        "foot.R": dict(rot=(25 * air, 0, 0), loc=(0, 0, 0.05 * air)),
        "head": dict(rot=(8 * crouch - 10 * air + 6 * settle, 0, 0)),
    }


SLIDE = {"dive": 0.55, "glide_end": 2.2, "length": 3.0}


def clip_slide(t):
    # Belly slide: crouch, flop forward, paddle along, push back up. The code
    # moves the penguin forward between `dive` and `glide_end`.
    crouch = window(t, 0.0, 0.3, 0.45, 0.6)
    down = window(t, 0.35, SLIDE["dive"], SLIDE["glide_end"], 2.65)
    paddle = math.sin(t * 2 * math.pi * 3) * window(t, 0.7, 0.9, 1.9, 2.1)
    pitch = 82 * down
    return {
        "root": dict(rot=(pitch, 0, 0), loc=(0, 0, 0.47 * math.sin(math.radians(pitch)))),
        "body": dict(scale=squash(-0.12 * crouch)),
        "head": dict(rot=(-38 * down + 6 * crouch, 0, 0)),
        "flipper.L": dict(rot=flap("L", 14 * down - 4 * crouch, -40 * down)),
        "flipper.R": dict(rot=flap("R", 14 * down - 4 * crouch, -40 * down)),
        "foot.L": dict(rot=(30 * down + 22 * paddle, 0, 0)),
        "foot.R": dict(rot=(30 * down - 22 * paddle, 0, 0)),
    }


def clip_dance(t):
    # 2.4 s happy dance: sways on the beat, alternating flipper pumps.
    env = window(t, 0.0, 0.15, 2.2, 2.4)
    beat = t * 2 * math.pi * (5 / 2.4) / 2  # five sways
    s = math.sin(beat)
    bounce = abs(math.sin(beat))
    return {
        "body": dict(rot=(0, 11 * s * env, 8 * s * env), loc=(0, 0, 0.04 * bounce * env), scale=squash(0.03 * bounce * env)),
        "head": dict(rot=(-5 * bounce * env, -6 * s * env, 0)),
        "flipper.L": dict(rot=flap("L", (25 + 55 * max(0, s)) * env)),
        "flipper.R": dict(rot=flap("R", (25 + 55 * max(0, -s)) * env)),
        "foot.L": dict(loc=(0, 0, 0.06 * max(0, -s) * env)),
        "foot.R": dict(loc=(0, 0, 0.06 * max(0, s) * env)),
    }


CLIPS = {
    # name: (function, seconds)
    "Idle": (clip_idle, 4.0),
    "Walk": (clip_walk, WALK_CYCLE),
    "Wave": (clip_wave, 1.6),
    "Flap": (clip_flap, 1.1),
    "Look": (clip_look, 3.0),
    "Blink": (clip_blink, 0.2),
    "Hop": (clip_hop, HOP_CROUCH + HOP_AIR + HOP_SETTLE),
    "Slide": (clip_slide, SLIDE["length"]),
    "Dance": (clip_dance, 2.4),
}


def bake_clips(arm):
    arm.animation_data_create()
    for name, (fn, seconds) in CLIPS.items():
        action = bpy.data.actions.new(name)
        action.use_fake_user = True
        arm.animation_data.action = action
        frames = round(seconds * FPS)
        bones = fn(0).keys()
        for f in range(frames + 1):
            values = fn(f / FPS)
            for bone_name in bones:
                pb = arm.pose.bones[bone_name]
                pose(pb, **values[bone_name])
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


def render_previews(arm, out_dir):
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 12
    scene.cycles.device = "CPU"
    scene.render.resolution_x = scene.render.resolution_y = 320
    scene.render.film_transparent = False
    world = bpy.data.worlds.new("preview") if not scene.world else scene.world
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.05, 0.07, 0.15, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 1.0
    cam_data = bpy.data.cameras.new("preview")
    cam = bpy.data.objects.new("preview", cam_data)
    scene.collection.objects.link(cam)
    cam.location = (1.5, -3.6, 0.9)
    cam.rotation_euler = (math.radians(82), 0, math.radians(22))
    cam_data.lens = 40
    scene.camera = cam
    sun_data = bpy.data.lights.new("sun", "SUN")
    sun_data.energy = 4
    sun = bpy.data.objects.new("sun", sun_data)
    sun.rotation_euler = (math.radians(50), 0, math.radians(30))
    scene.collection.objects.link(sun)

    shots = {
        "Rest": [None],
        "Walk": [0.0, 0.17, 0.5],
        "Wave": [0.6],
        "Flap": [0.1],
        "Look": [0.9],
        "Blink": [0.09],
        "Hop": [0.1, 0.45, 0.72],
        "Slide": [1.2],
        "Dance": [0.3],
    }
    for name, times in shots.items():
        for t in times:
            arm.animation_data.action = None
            for pb in arm.pose.bones:
                pose(pb)
            if t is not None:
                arm.animation_data.action = bpy.data.actions[name]
                scene.frame_set(round(t * FPS))
            scene.render.filepath = str(out_dir / f"{name}-{t if t is not None else 0}.png")
            bpy.ops.render.render(write_still=True)


def main():
    args = parse_args()
    mesh_obj = bpy.data.objects["pudgy"]
    for o in list(bpy.data.objects):
        if o is not mesh_obj:
            bpy.data.objects.remove(o)
    arm = build_rig(mesh_obj)
    bake_clips(arm)
    export(arm, mesh_obj, Path(args.out).resolve())
    if args.blend:
        bpy.ops.wm.save_as_mainfile(filepath=str(Path(args.blend).resolve()), copy=True)
    if args.preview:
        render_previews(arm, args.preview)
    print("RIG-DONE", args.out)


main()
