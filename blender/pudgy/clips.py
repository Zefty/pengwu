"""
Pengwu's animation clips, authored as key poses.

Every bone gets a Track of channels, each a list of (seconds, value) keys.
Values between keys follow a monotone cubic, so motion eases in and out of
every key without overshooting it; any overshoot is keyed on purpose. A
track's `delay` makes that bone lag behind the rest, which is where the
overlap and follow-through come from (head after body, flippers after head).

Channels (Blender armature axes; the penguin faces -Y, up is +Z):
  rx, ry, rz  degrees. +rx leans forward, +ry leans to its left (+X),
              +rz turns to its left
  lx, ly, lz  model units. -ly is forwards
  sq          squash (< 0) and stretch (> 0), roughly volume preserving
  out, fwd    flippers only: swing away from the body / tip forwards
  lid         eyes only: 0 open, 1 shut

Times shared with the site code (Penguin.tsx) are marked "keep in sync".
"""

import math

# --------------------------------------------------------------------------
# Curves
# --------------------------------------------------------------------------


def _monotone(keys, t, ease_ends=True):
    """Monotone cubic Hermite (Fritsch-Carlson) through `keys`."""
    ts = [k[0] for k in keys]
    vs = [k[1] for k in keys]
    n = len(keys)
    if n == 1 or t <= ts[0]:
        return vs[0]
    if t >= ts[-1]:
        return vs[-1]
    d = [(vs[i + 1] - vs[i]) / (ts[i + 1] - ts[i]) for i in range(n - 1)]
    m = [0.0] * n
    m[0] = 0.0 if ease_ends else d[0]
    m[-1] = 0.0 if ease_ends else d[-1]
    for i in range(1, n - 1):
        if d[i - 1] * d[i] <= 0:
            m[i] = 0.0
        else:
            h0, h1 = ts[i] - ts[i - 1], ts[i + 1] - ts[i]
            w1, w2 = 2 * h1 + h0, h1 + 2 * h0
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
    i = max(j for j in range(n - 1) if ts[j] <= t)
    h = ts[i + 1] - ts[i]
    s = (t - ts[i]) / h
    s2, s3 = s * s, s * s * s
    return (
        (2 * s3 - 3 * s2 + 1) * vs[i]
        + (s3 - 2 * s2 + s) * h * m[i]
        + (-2 * s3 + 3 * s2) * vs[i + 1]
        + (s3 - s2) * h * m[i + 1]
    )


class Track:
    """Keyed channels for one bone. A channel may also be a constant, or a
    function of the other channels' sampled values (`derived`)."""

    def __init__(self, delay=0.0, derived=None, **channels):
        self.delay = delay
        self.derived = derived or {}
        self.channels = channels

    def sample(self, t, length, loop):
        out = {}
        for name, keys in self.channels.items():
            if isinstance(keys, (int, float)):
                out[name] = float(keys)
                continue
            keys = sorted(keys)
            if loop:
                # Wrap so the cycle joins up smoothly.
                tt = (t - self.delay) % length
                wrapped = (
                    [(k - length, v) for k, v in keys[-3:-1]]
                    + keys
                    + [(k + length, v) for k, v in keys[1:3]]
                )
                out[name] = _monotone(wrapped, tt, ease_ends=False)
            else:
                out[name] = _monotone(keys, t - self.delay)
        for name, fn in self.derived.items():
            out[name] = fn(out)
        return out


def scaled(keys, k, offset=0.0):
    """The same keys scaled (and shifted) in value."""
    return [(t, v * k + offset) for t, v in keys]


def shifted(keys, dt):
    return [(t + dt, v) for t, v in keys]


class Clip:
    def __init__(self, name, length, tracks, loop=False):
        self.name, self.length, self.tracks, self.loop = name, length, tracks, loop

    def sample(self, t):
        return {bone: tr.sample(t, self.length, self.loop) for bone, tr in self.tracks.items()}


def both_flippers(delay=0.0, **channels):
    return {
        "flipper.L": Track(delay=delay, **channels),
        "flipper.R": Track(delay=delay, **channels),
    }


# --------------------------------------------------------------------------
# Idle: breathing, layered additively under everything else in the site.
# --------------------------------------------------------------------------

idle = Clip(
    "Idle",
    4.0,
    loop=True,
    tracks={
        # Slow inhale, brief hold, longer exhale.
        "body": Track(
            sq=[(0, 0), (1.5, 0.02), (2.0, 0.021), (4.0, 0)],
            ry=[(0, 0), (2.0, 1.2), (4.0, 0)],
        ),
        "head": Track(
            delay=0.25,
            rx=[(0, 0), (1.5, -2.0), (2.0, -2.0), (4.0, 0)],
            ry=[(0, 0), (2.0, -1.0), (4.0, 0)],
        ),
        **both_flippers(delay=0.4, out=[(0, 0), (1.5, 3.0), (2.0, 3.0), (4.0, 0)]),
    },
)

# --------------------------------------------------------------------------
# Walk: a waddle. One cycle is two steps; the left foot lands at 0.
# --------------------------------------------------------------------------

WALK_CYCLE = 0.7  # keep in sync: WALK_CYCLE in Penguin.tsx
STEP = WALK_CYCLE / 2
# How far a planted foot slides back relative to the body in one step, for
# the walk speed in the site (0.32 scene units/s at model scale 0.7).
STRIDE = 0.32 / 0.7 * STEP

# Rock onto the planted foot, hold it briefly, rock back through centre.
_roll = [(0, 0), (0.08, 8), (0.18, 10), (0.3, 4), (STEP, 0)]
_roll = _roll + [(t + STEP, -v) for t, v in _roll[1:]]


def _foot(delay):
    s = STRIDE / 2
    return Track(
        delay=delay,
        # Swing forwards (-y) lifted, then slide back at body speed while
        # planted, so the foot stays put on the ice.
        ly=[(0, s), (STEP, -s), (STEP * 1.5, 0), (WALK_CYCLE, s)],
        lz=[(0, 0), (0.05, 0.03), (0.16, 0.07), (0.29, 0.02), (STEP, 0), (0.5, 0), (WALK_CYCLE, 0)],
        # Peel off the toe, toe up through the swing, flat on landing.
        rx=[(0, 10), (0.14, -14), (0.31, -3), (STEP + 0.02, 0), (0.62, 0), (WALK_CYCLE, 10)],
    )


walk = Clip(
    "Walk",
    WALK_CYCLE,
    loop=True,
    tracks={
        "body": Track(
            rx=[(0, 5), (0.18, 7), (STEP, 5), (STEP + 0.18, 7), (WALK_CYCLE, 5)],
            ry=_roll,
            # The swinging side twists forwards.
            rz=[(0, -5), (STEP, 5), (WALK_CYCLE, -5)],
            # Low on landing, high passing over the planted foot.
            lz=[(0, 0), (0.06, -0.012), (0.18, 0.03), (STEP, 0), (STEP + 0.06, -0.012), (STEP + 0.18, 0.03), (WALK_CYCLE, 0)],
        ),
        # The head lags and counters the body so the eyes stay level-ish.
        "head": Track(
            delay=0.06,
            ry=scaled(_roll, -0.6),
            rz=[(0, 3), (STEP, -3), (WALK_CYCLE, 3)],
            rx=[(0, -2), (0.08, 0), (0.2, -3), (STEP, -2), (STEP + 0.08, 0), (STEP + 0.2, -3), (WALK_CYCLE, -2)],
        ),
        # Held out for balance; the high side swings out, lagging the rock.
        "flipper.L": Track(delay=0.08, out=scaled(_roll, -0.7, 18), fwd=[(0, 8), (STEP, -8), (WALK_CYCLE, 8)]),
        "flipper.R": Track(delay=0.08, out=scaled(_roll, 0.7, 18), fwd=[(0, -8), (STEP, 8), (WALK_CYCLE, -8)]),
        # Right foot swings while the left is planted, and vice versa.
        "foot.R": _foot(0.0),
        "foot.L": _foot(STEP),
    },
)

# --------------------------------------------------------------------------
# One-off moves
# --------------------------------------------------------------------------

look = Clip(
    "Look",
    3.0,
    tracks={
        # Small wind-up, quick eased turn with a little overshoot, hold with a
        # curious tilt, sweep to the other side, then back.
        "head": Track(
            rz=[(0, 0), (0.1, -4), (0.38, 46), (0.5, 41), (1.25, 41), (1.62, -44), (1.74, -39), (2.45, -39), (2.85, 0), (3.0, 0)],
            ry=[(0, 0), (0.5, 0), (0.75, 9), (1.2, 8), (1.45, 0), (1.9, -8), (2.4, -7), (2.75, 0), (3.0, 0)],
            rx=[(0, 0), (0.5, -3), (1.25, -3), (1.55, 0), (1.9, -3), (2.45, -3), (2.85, 0), (3.0, 0)],
        ),
        # The body turns a little after the head.
        "body": Track(
            delay=0.12,
            rz=[(0, 0), (0.38, 10), (1.25, 10), (1.62, -10), (2.45, -10), (2.85, 0), (3.0, 0)],
        ),
        **both_flippers(delay=0.2, out=[(0, 0), (0.45, 4), (1.6, 2), (2.5, 4), (2.9, 0)]),
    },
)

wave = Clip(
    "Wave",
    2.0,
    tracks={
        # Its right flipper (-X side): wind up, raise with overshoot, three
        # waves that lose a little energy, lower with a small undershoot.
        "flipper.R": Track(
            out=[(0, 0), (0.12, -6), (0.36, 140), (0.46, 126), (0.6, 146), (0.76, 118), (0.92, 145), (1.08, 120), (1.24, 140), (1.4, 126), (1.75, -6), (1.9, 2), (2.0, 0)],
            fwd=[(0, 0), (0.36, 15), (1.4, 15), (1.75, 0), (2.0, 0)],
        ),
        "flipper.L": Track(delay=0.1, out=[(0, 0), (0.4, 10), (1.4, 10), (1.8, 0), (2.0, 0)]),
        "body": Track(
            ry=[(0, 0), (0.12, -2), (0.42, 5), (1.4, 5), (1.8, 0), (2.0, 0)],
            sq=[(0, 0), (0.12, -0.03), (0.34, 0.02), (0.5, 0), (2.0, 0)],
        ),
        # Tilts towards the waving flipper, bobbing a beat behind each wave.
        "head": Track(
            delay=0.05,
            ry=[(0, 0), (0.4, -9), (0.6, -11), (0.76, -7), (0.92, -11), (1.08, -7), (1.24, -10), (1.4, -9), (1.85, 0), (2.0, 0)],
            rx=[(0, 0), (0.12, 3), (0.42, -5), (1.4, -5), (1.85, 0), (2.0, 0)],
        ),
    },
)

flap = Clip(
    "Flap",
    1.3,
    tracks={
        # Snappy up-strokes, slower down-strokes, then a settle.
        **both_flippers(
            out=[(0, 0), (0.1, -8), (0.18, 75), (0.3, 12), (0.38, 78), (0.5, 12), (0.58, 80), (0.72, 8), (0.86, 22), (1.0, 0), (1.3, 0)],
        ),
        "body": Track(
            delay=0.03,
            lz=[(0, 0), (0.1, -0.01), (0.2, 0.035), (0.3, 0), (0.4, 0.035), (0.5, 0), (0.6, 0.035), (0.72, 0), (1.3, 0)],
            sq=[(0, 0), (0.1, -0.05), (0.2, 0.04), (0.3, -0.03), (0.4, 0.04), (0.5, -0.03), (0.6, 0.04), (0.74, -0.04), (0.9, 0.01), (1.05, 0), (1.3, 0)],
        ),
        "head": Track(delay=0.06, rx=[(0, 0), (0.15, -10), (0.75, -10), (1.0, 0), (1.3, 0)]),
    },
)

# keep in sync: HOP_* in Penguin.tsx (crouch, airborne, settle)
HOP_CROUCH, HOP_AIR, HOP_SETTLE = 0.16, 0.5, 0.5
_land = HOP_CROUCH + HOP_AIR
hop = Clip(
    "Hop",
    HOP_CROUCH + HOP_AIR + HOP_SETTLE,
    tracks={
        # Crouch (anticipation), stretch off the ice, round out in the air,
        # squash on landing, wobble back.
        "body": Track(
            sq=[(0, 0), (HOP_CROUCH, -0.17), (0.22, 0.12), (0.36, 0.02), (_land - 0.06, 0.03), (_land, -0.15), (_land + 0.08, 0.05), (_land + 0.18, -0.02), (_land + 0.3, 0.01), (_land + HOP_SETTLE, 0)],
            rx=[(0, 0), (HOP_CROUCH, 8), (0.3, -4), (_land - 0.06, 4), (_land + 0.04, 6), (_land + 0.24, 0), (_land + HOP_SETTLE, 0)],
        ),
        # Flippers swing back for the crouch, up for lift, keep going down
        # after the landing (follow-through), then settle.
        **both_flippers(
            delay=0.02,
            out=[(0, 0), (HOP_CROUCH, -8), (0.28, 70), (0.45, 85), (_land - 0.04, 95), (_land + 0.04, 30), (_land + 0.14, 6), (_land + 0.26, 16), (_land + 0.39, 4), (_land + HOP_SETTLE, 0)],
            fwd=[(0, 0), (HOP_CROUCH, -15), (0.3, 10), (_land - 0.04, 0), (_land + HOP_SETTLE, 0)],
        ),
        "foot.L": Track(rx=[(0, 0), (HOP_CROUCH, 0), (0.26, 30), (0.55, 20), (_land - 0.02, 0), (_land + HOP_SETTLE, 0)], lz=[(0, 0), (0.3, 0.03), (0.55, 0.02), (_land - 0.02, 0), (_land + HOP_SETTLE, 0)]),
        "foot.R": Track(rx=[(0, 0), (HOP_CROUCH, 0), (0.26, 30), (0.55, 20), (_land - 0.02, 0), (_land + HOP_SETTLE, 0)], lz=[(0, 0), (0.3, 0.03), (0.55, 0.02), (_land - 0.02, 0), (_land + HOP_SETTLE, 0)]),
        "head": Track(
            delay=0.04,
            rx=[(0, 0), (HOP_CROUCH, 10), (0.3, -10), (_land - 0.06, -4), (_land + 0.04, 10), (_land + 0.19, -3), (_land + 0.34, 0), (_land + HOP_SETTLE, 0)],
        ),
    },
)

# keep in sync: SLIDE_* in Penguin.tsx. The site moves the penguin forwards
# between `dive` and `glide_end`.
SLIDE = {"dive": 0.45, "glide_end": 2.3, "length": 3.2}
_pitch = [(0, 0), (0.3, -6), (0.45, 20), (0.62, 84), (0.75, 80), (2.2, 80), (2.45, 40), (2.65, -6), (2.8, 2), (2.95, 0), (3.2, 0)]
slide = Clip(
    "Slide",
    SLIDE["length"],
    tracks={
        # Lean back, flop onto the belly, glide, push back up. Lifting the
        # root by the pitch keeps the belly on the ice instead of in it.
        "root": Track(
            rx=_pitch,
            derived={"lz": lambda v: 0.47 * max(0.0, math.sin(math.radians(v["rx"])))},
        ),
        "body": Track(
            sq=[(0, 0), (0.3, -0.1), (0.45, 0.06), (0.6, 0), (2.2, 0), (2.6, -0.08), (2.75, 0.04), (2.9, 0), (3.2, 0)],
            ry=[(0, 0), (0.7, 0), (1.1, 4), (1.5, -4), (1.9, 3), (2.2, 0), (3.2, 0)],
        ),
        # Looks ahead while sliding; a little "brr" shake once it's up.
        "head": Track(
            # The body pitches ~80° forwards, so the head tips back nearly as far
            # to look along the ice rather than into it.
            rx=[(0, 0), (0.3, 6), (0.62, -70), (2.2, -68), (2.6, 0), (3.2, 0)],
            rz=[(0, 0), (2.75, 0), (2.82, 12), (2.9, -12), (2.98, 9), (3.06, -6), (3.14, 0), (3.2, 0)],
        ),
        **both_flippers(
            delay=0.04,
            out=[(0, 0), (0.3, -6), (0.6, 35), (1.0, 45), (1.4, 30), (1.8, 42), (2.2, 35), (2.6, 10), (2.78, 40), (2.95, 5), (3.2, 0)],
            fwd=[(0, 0), (0.6, -55), (2.2, -55), (2.6, 0), (3.2, 0)],
        ),
        # Paddling kicks while on its belly, each foot out of step.
        "foot.R": Track(rx=[(0, 0), (0.6, 30), (0.75, 50), (0.9, 20), (1.05, 50), (1.2, 20), (1.35, 45), (1.5, 25), (1.7, 30), (2.2, 30), (2.5, 0), (3.2, 0)]),
        "foot.L": Track(delay=0.075, rx=[(0, 0), (0.6, 30), (0.75, 50), (0.9, 20), (1.05, 50), (1.2, 20), (1.35, 45), (1.5, 25), (1.7, 30), (2.2, 30), (2.5, 0), (3.2, 0)]),
    },
)


def _dance():
    beat = 0.4
    beats = 6
    length = beat * beats
    sway, bounce, sq, flip_l, flip_r, foot_l, foot_r = [], [], [], [], [], [], []
    for b in range(beats + 1):
        t = b * beat
        side = 0 if b in (0, beats) else (1 if b % 2 else -1)
        sway.append((t, 9 * side))
        flip_l.append((t + 0.05, 8 + 60 * max(0, side) if 0 < b < beats else 0))
        flip_r.append((t + 0.05, 8 + 60 * max(0, -side) if 0 < b < beats else 0))
        if b < beats:
            # Down on the beat, up between beats.
            sq += [(t, -0.05 if b else 0), (t + beat / 2, 0.03)]
            bounce += [(t, 0), (t + beat / 2, 0.04)]
            foot_l.append((t + beat / 2, 0.05 if side < 0 else 0))
            foot_r.append((t + beat / 2, 0.05 if side > 0 else 0))
    end = [(length, 0)]
    return Clip(
        "Dance",
        length,
        tracks={
            "body": Track(ry=sway, rz=scaled(sway, 0.6), lz=bounce + end, sq=sq + end),
            "head": Track(delay=0.08, ry=scaled(sway, -0.6), rx=[(t, 4 * (i % 2)) for i, (t, _) in enumerate(bounce)] + end),
            "flipper.L": Track(out=[(0, 0)] + flip_l),
            "flipper.R": Track(out=[(0, 0)] + flip_r),
            "foot.L": Track(lz=[(0, 0)] + foot_l + end),
            "foot.R": Track(lz=[(0, 0)] + foot_r + end),
        },
    )


dance = _dance()

blink = Clip(
    "Blink",
    0.2,
    tracks={
        # Snap shut, hold a frame, ease open.
        "eye.L": Track(lid=[(0, 0), (0.05, 1), (0.08, 1), (0.2, 0)]),
        "eye.R": Track(lid=[(0, 0), (0.05, 1), (0.08, 1), (0.2, 0)]),
    },
)

CLIPS = [idle, walk, look, wave, flap, hop, slide, dance, blink]
