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
  out, fwd    arms (flipper.*) and hands (hand.*): swing away from the body
              and up / tip forwards. A hand's angles add to its arm's.
  swing       arms and hands: tip in towards the middle
  lid         eyes only: 0 open, 1 shut

He acts like a cartoon person rather than a bird: arms swing when he walks,
he waves from the wrist, points, shrugs, scratches his head.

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


def both(part, delay=0.0, **channels):
    """The same track on both arms ("flipper") or both hands ("hand")."""
    return {
        f"{part}.L": Track(delay=delay, **channels),
        f"{part}.R": Track(delay=delay, **channels),
    }


# --------------------------------------------------------------------------
# Idle: breathing, layered additively under everything else in the site.
# --------------------------------------------------------------------------

idle = Clip(
    "Idle",
    4.0,
    loop=True,
    tracks={
        # Slow inhale, brief hold, longer exhale, a little weight shift.
        "body": Track(
            sq=[(0, 0), (1.5, 0.02), (2.0, 0.021), (4.0, 0)],
            ry=[(0, 0), (2.0, 1.2), (4.0, 0)],
        ),
        "head": Track(
            delay=0.25,
            rx=[(0, 0), (1.5, -2.0), (2.0, -2.0), (4.0, 0)],
            ry=[(0, 0), (2.0, -1.0), (4.0, 0)],
        ),
        **both("flipper", delay=0.4, out=[(0, 0), (1.5, 2.5), (2.0, 2.5), (4.0, 0)]),
        **both("hand", delay=0.55, out=[(0, 0), (1.5, 3.0), (2.0, 3.0), (4.0, 0)]),
    },
)

# --------------------------------------------------------------------------
# Walk: an upright toddler walk. One cycle is two steps; the left foot lands
# at 0. Arms swing opposite the legs, hands trail the arms.
# --------------------------------------------------------------------------

WALK_CYCLE = 0.7  # keep in sync: WALK_SPEED in Penguin.tsx sets the stride
STEP = WALK_CYCLE / 2
# How far a planted foot slides back relative to the body in one step, for
# the walk speed in the site (0.32 scene units/s at model scale 0.7).
STRIDE = 0.32 / 0.7 * STEP

# A gentle rock onto the planted foot (short legs), back through centre.
_roll = [(0, 0), (0.08, 4), (0.18, 5), (0.3, 2), (STEP, 0)]
_roll = _roll + [(t + STEP, -v) for t, v in _roll[1:]]
# Left arm forwards as the right foot swings forwards, and vice versa.
_arm_l = [(0, -24), (STEP, 24), (WALK_CYCLE, -24)]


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
            rx=[(0, 4), (0.18, 5), (STEP, 4), (STEP + 0.18, 5), (WALK_CYCLE, 4)],
            ry=_roll,
            # The swinging leg's side twists forwards a touch.
            rz=[(0, -4), (STEP, 4), (WALK_CYCLE, -4)],
            # Low on landing, high passing over the planted foot.
            lz=[(0, 0), (0.06, -0.01), (0.18, 0.035), (STEP, 0), (STEP + 0.06, -0.01), (STEP + 0.18, 0.035), (WALK_CYCLE, 0)],
        ),
        "head": Track(
            delay=0.06,
            ry=scaled(_roll, -0.6),
            rx=[(0, -1), (0.08, 1), (0.2, -2), (STEP, -1), (STEP + 0.08, 1), (STEP + 0.2, -2), (WALK_CYCLE, -1)],
        ),
        "flipper.L": Track(fwd=_arm_l, out=6),
        "flipper.R": Track(fwd=scaled(_arm_l, -1), out=6),
        # Hands trail the arms (follow-through).
        "hand.L": Track(delay=0.07, fwd=scaled(_arm_l, 0.4)),
        "hand.R": Track(delay=0.07, fwd=scaled(_arm_l, -0.4)),
        # Right foot swings while the left is planted, and vice versa.
        "foot.R": _foot(0.0),
        "foot.L": _foot(STEP),
    },
)

# --------------------------------------------------------------------------
# Gestures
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
    },
)

# A cartoon hello: wind up, arm shoots up overhead, the hand waggles from
# the wrist while the arm sways, a friendly head tilt, then it drops.
_waggle = [(0, 0), (0.3, 10), (0.44, 38), (0.58, -30), (0.72, 38), (0.86, -30), (1.0, 36), (1.14, -28), (1.28, 32), (1.42, -20), (1.6, 0), (2.2, 0)]
wave = Clip(
    "Wave",
    2.2,
    tracks={
        "flipper.R": Track(
            # Up and out to the side, tipped towards the viewer so it reads
            # in silhouette (straight overhead it hides behind the head).
            out=[(0, 0), (0.12, -8), (0.32, 125), (0.4, 132), (0.5, 120), (0.75, 126), (1.0, 116), (1.25, 124), (1.55, 116), (1.8, -8), (1.95, 3), (2.2, 0)],
            fwd=[(0, 0), (0.12, -10), (0.32, 28), (1.55, 28), (1.8, 0), (2.2, 0)],
        ),
        "hand.R": Track(delay=0.03, out=_waggle),
        "flipper.L": Track(delay=0.1, out=[(0, 0), (0.4, 6), (1.6, 6), (1.9, 0), (2.2, 0)]),
        "body": Track(
            ry=[(0, 0), (0.12, -2), (0.4, 6), (1.55, 6), (1.9, 0), (2.2, 0)],
            sq=[(0, 0), (0.12, -0.04), (0.32, 0.03), (0.5, 0), (2.2, 0)],
        ),
        # Tilts towards the waving arm, bobbing a beat behind the hand.
        "head": Track(
            delay=0.05,
            ry=[(0, 0), (0.4, -11), (0.58, -13), (0.72, -9), (0.86, -13), (1.0, -9), (1.14, -12), (1.28, -9), (1.55, -10), (1.9, 0), (2.2, 0)],
            rx=[(0, 0), (0.12, 3), (0.4, -6), (1.55, -6), (1.9, 0), (2.2, 0)],
        ),
    },
)

# "You!": pulls back, thrusts an arm out at the viewer, two little jabs with
# nods, then drops it.
point = Clip(
    "Point",
    1.9,
    tracks={
        "flipper.R": Track(
            fwd=[(0, 0), (0.15, -22), (0.36, 92), (0.46, 84), (0.7, 88), (0.8, 80), (0.9, 88), (1.0, 82), (1.35, 84), (1.65, -5), (1.8, 2), (1.9, 0)],
            out=[(0, 0), (0.36, 30), (1.35, 30), (1.65, 0), (1.9, 0)],
        ),
        "hand.R": Track(delay=0.04, fwd=[(0, 0), (0.15, -10), (0.36, -6), (1.35, -6), (1.65, 0), (1.9, 0)]),
        "body": Track(
            rx=[(0, 0), (0.15, -4), (0.4, 7), (1.35, 6), (1.7, 0), (1.9, 0)],
            rz=[(0, 0), (0.36, 6), (1.35, 6), (1.7, 0), (1.9, 0)],
        ),
        "head": Track(
            delay=0.04,
            rx=[(0, 0), (0.4, -4), (0.7, 4), (0.8, -2), (0.9, 4), (1.0, -2), (1.35, 0), (1.7, 0), (1.9, 0)],
        ),
    },
)

# "Who knows?": shoulders up, arms out with the hands flicked up, head tilt.
shrug = Clip(
    "Shrug",
    1.7,
    tracks={
        **both(
            "flipper",
            out=[(0, 0), (0.1, -5), (0.32, 58), (0.42, 52), (1.05, 55), (1.35, -4), (1.5, 2), (1.7, 0)],
            fwd=[(0, 0), (0.32, 28), (1.05, 28), (1.35, 0), (1.7, 0)],
        ),
        **both("hand", delay=0.03, out=[(0, 0), (0.32, 38), (0.42, 30), (1.05, 32), (1.35, 0), (1.7, 0)]),
        "body": Track(
            lz=[(0, 0), (0.1, -0.01), (0.3, 0.03), (1.05, 0.03), (1.3, 0), (1.7, 0)],
            sq=[(0, 0), (0.1, -0.03), (0.3, 0.04), (1.05, 0.035), (1.3, -0.01), (1.5, 0), (1.7, 0)],
        ),
        "head": Track(
            delay=0.05,
            ry=[(0, 0), (0.35, 13), (1.05, 12), (1.4, 0), (1.7, 0)],
            rz=[(0, 0), (0.35, -8), (1.05, -7), (1.4, 0), (1.7, 0)],
            rx=[(0, 0), (0.35, -4), (1.05, -4), (1.4, 0), (1.7, 0)],
        ),
    },
)

# "Hmm...": hand up to the side of the head for a scratch, looking up.
_scratch = [(0, 0), (0.42, -36)] + [(0.5 + i * 0.1, -26 if i % 2 else -46) for i in range(12)] + [(1.75, -36), (2.05, 0), (2.5, 0)]
scratch = Clip(
    "Scratch",
    2.5,
    tracks={
        "flipper.R": Track(
            out=[(0, 0), (0.12, -6), (0.42, 150), (0.5, 146), (1.75, 146), (2.05, -6), (2.2, 2), (2.5, 0)],
            fwd=[(0, 0), (0.42, 12), (1.75, 12), (2.05, 0), (2.5, 0)],
        ),
        "hand.R": Track(out=_scratch),
        "head": Track(
            delay=0.05,
            ry=[(0, 0), (0.45, 10), (1.75, 9), (2.1, 0), (2.5, 0)],
            rz=[(0, 0), (0.45, -6), (1.75, -6), (2.1, 0), (2.5, 0)],
            rx=[(0, 0), (0.45, -6), (1.75, -6), (2.1, 0), (2.5, 0)],
        ),
        "body": Track(ry=[(0, 0), (0.45, 4), (1.75, 4), (2.1, 0), (2.5, 0)]),
    },
)

# A big stretch with a yawn: arms overhead, lean back, eyes shut, then flop.
stretch = Clip(
    "Stretch",
    2.8,
    tracks={
        **both(
            "flipper",
            out=[(0, 0), (0.15, -6), (0.6, 152), (1.55, 156), (1.85, -10), (2.05, 4), (2.3, 0), (2.8, 0)],
            fwd=[(0, 0), (0.6, 8), (1.55, 8), (1.85, 0), (2.8, 0)],
        ),
        **both("hand", delay=0.05, out=[(0, 0), (0.6, -22), (1.55, -26), (1.85, 0), (2.8, 0)]),
        "body": Track(
            sq=[(0, 0), (0.15, -0.03), (0.6, 0.06), (1.55, 0.065), (1.85, -0.04), (2.1, 0.01), (2.4, 0), (2.8, 0)],
            rx=[(0, 0), (0.6, -8), (1.55, -9), (1.9, 0), (2.8, 0)],
        ),
        "head": Track(
            delay=0.05,
            rx=[(0, 0), (0.6, -16), (1.55, -18), (1.9, 2), (2.2, 0), (2.8, 0)],
            ry=[(0, 0), (0.9, 4), (1.4, -3), (1.8, 0), (2.8, 0)],
        ),
        **both("eye", lid=[(0, 0), (0.45, 0), (0.6, 1), (1.6, 1), (1.75, 0), (2.8, 0)]),
    },
)

# Hands on hips, chest out, tapping a foot.
_tap = [(0, 0), (0.7, 0)] + [(0.8 + i * 0.15, -16 if i % 2 == 0 else 0) for i in range(8)] + [(2.2, 0), (2.6, 0)]
hips = Clip(
    "Hips",
    2.6,
    tracks={
        **both(
            "flipper",
            fwd=[(0, 0), (0.3, -28), (2.2, -28), (2.5, 0), (2.6, 0)],
            out=[(0, 0), (0.3, 42), (2.2, 42), (2.5, 0), (2.6, 0)],
        ),
        **both("hand", delay=0.03, out=[(0, 0), (0.3, -75), (2.2, -75), (2.5, 0), (2.6, 0)]),
        "body": Track(
            rx=[(0, 0), (0.3, -6), (2.2, -6), (2.5, 0), (2.6, 0)],
            sq=[(0, 0), (0.3, 0.02), (2.2, 0.02), (2.5, 0), (2.6, 0)],
        ),
        "head": Track(
            delay=0.05,
            rx=[(0, 0), (0.35, -9), (2.2, -8), (2.5, 0), (2.6, 0)],
            ry=[(0, 0), (0.4, 6), (2.2, 6), (2.5, 0), (2.6, 0)],
        ),
        "foot.R": Track(rx=_tap),
    },
)

# keep in sync: CROUCH, AIR, SETTLE in Penguin.tsx
HOP_CROUCH, HOP_AIR, HOP_SETTLE = 0.16, 0.5, 0.5
_land = HOP_CROUCH + HOP_AIR
_feet_hop = dict(
    rx=[(0, 0), (HOP_CROUCH, 0), (0.26, 30), (0.55, 20), (_land - 0.02, 0), (_land + HOP_SETTLE, 0)],
    lz=[(0, 0), (0.3, 0.03), (0.55, 0.02), (_land - 0.02, 0), (_land + HOP_SETTLE, 0)],
)
hop = Clip(
    "Hop",
    HOP_CROUCH + HOP_AIR + HOP_SETTLE,
    tracks={
        # Crouch with arms back, jump with both arms up ("yay!"), squash on
        # landing as the arms come down past the hips, wobble back.
        "body": Track(
            sq=[(0, 0), (HOP_CROUCH, -0.17), (0.22, 0.12), (0.36, 0.02), (_land - 0.06, 0.03), (_land, -0.15), (_land + 0.08, 0.05), (_land + 0.18, -0.02), (_land + 0.3, 0.01), (_land + HOP_SETTLE, 0)],
            rx=[(0, 0), (HOP_CROUCH, 8), (0.3, -4), (_land - 0.06, 4), (_land + 0.04, 6), (_land + 0.24, 0), (_land + HOP_SETTLE, 0)],
        ),
        **both(
            "flipper",
            delay=0.02,
            out=[(0, 0), (HOP_CROUCH, 8), (0.3, 112), (0.45, 128), (_land - 0.04, 124), (_land + 0.06, 40), (_land + 0.16, -6), (_land + 0.3, 5), (_land + 0.45, 0), (_land + HOP_SETTLE, 0)],
            fwd=[(0, 0), (HOP_CROUCH, -28), (0.3, 10), (_land, 8), (_land + 0.2, 0), (_land + HOP_SETTLE, 0)],
        ),
        **both("hand", delay=0.05, out=[(0, 0), (HOP_CROUCH, -10), (0.32, 25), (_land, 15), (_land + 0.12, -20), (_land + 0.3, 0), (_land + HOP_SETTLE, 0)]),
        "foot.L": Track(**_feet_hop),
        "foot.R": Track(**_feet_hop),
        "head": Track(
            delay=0.04,
            rx=[(0, 0), (HOP_CROUCH, 10), (0.3, -10), (_land - 0.06, -4), (_land + 0.04, 10), (_land + 0.19, -3), (_land + 0.34, 0), (_land + HOP_SETTLE, 0)],
        ),
    },
)


def _dance():
    # A little boogie: bounce on the beat, sway side to side, arms bent up in
    # front swinging along with the body.
    beat = 0.4
    beats = 6
    length = beat * beats
    sway, bounce, sq, foot_l, foot_r = [], [], [], [], []
    for b in range(beats + 1):
        t = b * beat
        side = 0 if b in (0, beats) else (1 if b % 2 else -1)
        sway.append((t, 9 * side))
        if b < beats:
            # Down on the beat, up between beats.
            sq += [(t, -0.05 if b else 0), (t + beat / 2, 0.03)]
            bounce += [(t, 0), (t + beat / 2, 0.04)]
            foot_l.append((t + beat / 2, 0.05 if side < 0 else 0))
            foot_r.append((t + beat / 2, 0.05 if side > 0 else 0))
    end = [(length, 0)]
    raised = [(0, 0), (0.25, 1), (length - 0.25, 1), (length, 0)]
    arms = dict(fwd=scaled(raised, 55), out=scaled(raised, 16))
    hands = dict(fwd=scaled(raised, 40), out=scaled(raised, -25))
    return Clip(
        "Dance",
        length,
        tracks={
            "body": Track(ry=sway, rz=scaled(sway, 0.6), lz=bounce + end, sq=sq + end),
            "head": Track(delay=0.08, ry=scaled(sway, -0.6), rx=[(t, 4 * (i % 2)) for i, (t, _) in enumerate(bounce)] + end),
            # Leaning left (+) swings the arms to his left: the left arm out,
            # the right arm in.
            "flipper.L": Track(delay=0.05, swing=scaled(sway, -2.2), **arms),
            "flipper.R": Track(delay=0.05, swing=scaled(sway, 2.2), **arms),
            "hand.L": Track(delay=0.1, **hands),
            "hand.R": Track(delay=0.1, **hands),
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
        **both("eye", lid=[(0, 0), (0.05, 1), (0.08, 1), (0.2, 0)]),
    },
)

CLIPS = [idle, walk, look, wave, point, shrug, scratch, stretch, hips, hop, dance, blink]
