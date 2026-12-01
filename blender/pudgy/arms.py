"""
Rebuild Pengwu's arms.

The source model's flippers are bumps on the sides of the body, fused to it
along their whole length, so they can't move like arms: lifting one either
stretches a web of skin or, cut free, leaves a raw edge and a hole. This
replaces them:

1. Model the body's skin under each flipper: per height slice, the body's
   radius as a smooth function of the angle around it, fitted to the skin
   in front of and behind the flipper.
2. Remove the flipper and fill the body with smooth skin on that model: an
   evenly triangulated patch, eased into the skin round it.
3. Build a new arm: a rounded, tapered flipper (a little flat, like the
   original) growing out of a ball at the shoulder. The ball is sunk into
   the body and the arm turns about its centre, so in any pose the shoulder
   stays seated in the body with no gap, seam or stretched skin. The arm has
   rings of geometry along its length, so it bends smoothly at the wrist.

Arm vertices carry an int attribute "arm" (+1 left, -1 right) and a float
"arm_t" (distance along the arm from the shoulder pivot) for skinning;
remodel_arms() returns each arm's pivot, direction and length for the rig.
"""

import math
from collections import defaultdict
from dataclasses import dataclass

import bmesh
import numpy as np
from mathutils import Vector
from mathutils.geometry import delaunay_2d_cdt

# --- Body -------------------------------------------------------------------

WEDGE = math.radians(28)  # the flipper's half-width around the body, with margin
REACH = math.radians(75)  # how far round the body the skin is sampled for the fit
Z_RANGE = (-0.64, 0.44)  # heights the fit covers; the flippers sit within
CUT = 0.006  # the flipper is whatever stands this proud of the skin (fit noise ~3 mm)
FIN_TOP = 0.34  # the old flipper blends into the neck by here
BAND = 3  # rings of skin round each hole that ease into the new patch
ARC = 0.5  # body radius, to turn angles into distances for triangulating

# --- New arm (model units; the penguin is ~1.9 tall) -------------------------

SHOULDER_Z = 0.12  # pivot height: just under the neck, where the old fin rose
SHOULDER_INSET = 0.0  # how deep the pivot sits inside the skin (on it: the
# ball then stands out like the old flipper's shoulder did)
# The arm's outline along its length: circles (distance from the pivot,
# radius) for the shoulder ball, the broadest part of the flipper and the
# tip, wrapped smoothly (their convex hull).
CIRCLES = ((0.0, 0.095), (0.21, 0.115), (0.44, 0.066))
FLAT = 0.66  # flipper thickness / width, once clear of the shoulder ball
TIP_ROUND = 0.8  # ... easing back towards round at the tip
CLEARANCE = 0.0  # gap between the hanging arm and the belly: just resting on it
WRIST = 0.25  # where the hand bone starts, along the arm
RINGS, SEGMENTS = 48, 24


@dataclass
class Arm:
    pivot: Vector  # shoulder: the ball's centre, which the arm turns about
    axis: Vector  # unit vector from the shoulder towards the tip, at rest
    length: float  # pivot to tip
    wrist: float  # distance along the arm where the hand begins


class BodySide:
    """The body's skin on one side (sign +1 left, -1 right) as
    radius(angle, height) about the vertical axis."""

    def __init__(self, co, sign):
        self.sign = sign
        x, y, z = co[:, 0] * sign, co[:, 1], co[:, 2]
        th = np.arctan2(y, x)
        rho = np.hypot(x, y)
        self.zs = np.arange(Z_RANGE[0], Z_RANGE[1] + 1e-6, 0.02)
        coefs = []
        for zc in self.zs:
            m = (np.abs(z - zc) < 0.025) & (np.abs(th) > WEDGE) & (np.abs(th) < REACH)
            c, *_ = np.linalg.lstsq(self._basis(th[m]), rho[m], rcond=None)
            coefs.append(c)
        c = np.array(coefs)
        # Smooth along the height so normals don't ripple slice to slice.
        for _ in range(2):
            c[1:-1] = 0.25 * c[:-2] + 0.5 * c[1:-1] + 0.25 * c[2:]
        self.coefs = c

    @staticmethod
    def _basis(th):
        th = np.atleast_1d(np.asarray(th, dtype=np.float64))
        return np.stack([np.ones_like(th), th, th**2, th**3, th**4], -1)

    def radius(self, th, z):
        # Catmull-Rom between slices: smooth in height (linear blending kinks
        # the slope at every slice, which shows as bands in the shading).
        last = len(self.zs) - 1
        i = float(np.interp(z, self.zs, np.arange(len(self.zs))))
        i1 = min(int(math.floor(i)), last - 1)
        f = i - i1
        c0, c1, c2, c3 = (self.coefs[min(max(k, 0), last)] for k in (i1 - 1, i1, i1 + 1, i1 + 2))
        c = 0.5 * (
            2 * c1
            + (c2 - c0) * f
            + (2 * c0 - 5 * c1 + 4 * c2 - c3) * f * f
            + (3 * c1 - c0 - 3 * c2 + c3) * f * f * f
        )
        return float(self._basis(th)[0] @ c)

    def polar(self, co):
        return math.atan2(co.y, co.x * self.sign), co.z

    def proud(self, co):
        """How far `co` stands out from the skin."""
        th, z = self.polar(co)
        return math.hypot(co.x, co.y) - self.radius(th, z)

    def point(self, th, z, lift=0.0):
        r = self.radius(th, z) + lift
        return Vector((self.sign * r * math.cos(th), r * math.sin(th), z))


def remodel_arms(mesh_obj, image):
    """Replace both flippers (see module docstring). `image` is the colour
    texture, used to colour the new skin and arms. Returns {"L"/"R": Arm}."""
    bm = bmesh.new()
    bm.from_mesh(mesh_obj.data)
    uv = bm.loops.layers.uv.active
    arm_layer = bm.verts.layers.int.new("arm")
    t_layer = bm.verts.layers.float.new("arm_t")
    texture = _Texture(image)
    co = np.array([v.co[:] for v in bm.verts])
    sides = (("L", 1), ("R", -1))
    bodies = {side: BodySide(co, sign) for side, sign in sides}
    skin_uvs = {side: _remove_flipper(bm, uv, bodies[side], sign, texture) for side, sign in sides}
    pivots = {side: _pivot(bodies[side], sign) for side, sign in sides}
    # One hang for both arms (the body isn't quite symmetrical): the larger
    # of the two, so neither presses into the belly.
    tilt = max(_fit_tilt(bodies[side], sign, pivots[side]) for side, sign in sides)
    arms = {
        side: _add_arm(bm, uv, arm_layer, t_layer, sign, pivots[side], tilt, skin_uvs[side])
        for side, sign in sides
    }
    bm.to_mesh(mesh_obj.data)
    bm.free()
    mesh_obj.data.update()
    return arms


# --------------------------------------------------------------------------
# Removing the old flipper
# --------------------------------------------------------------------------


def _remove_flipper(bm, uv, body, sign, texture):
    """Delete the flipper and fill the hole with skin. Returns the UV of the
    skin colour round it."""

    def near(v):
        th, z = body.polar(v.co)
        return v.co.x * sign > 0 and abs(th) < WEDGE + math.radians(12) and Z_RANGE[0] + 0.04 < z < FIN_TOP

    proud = {v: (body.proud(v.co) if near(v) else -1.0) for v in bm.verts}

    # The flipper: everything standing proud of the skin, connected to its tip.
    tip = max(bm.verts, key=lambda v: v.co.x * sign)
    fin, stack = {tip}, [tip]
    while stack:
        v = stack.pop()
        for e in v.link_edges:
            w = e.other_vert(v)
            if w not in fin and proud[w] > CUT:
                fin.add(w)
                stack.append(w)

    # Where the flipper's edge curls under into a crevice, the underside of
    # that lip sits close to the skin and folds back over itself; take it
    # too. A fold shows as a face that flips over when flattened into the
    # skin's angle/height coordinates.
    def flat_area(f):
        return _signed_area([Vector((body.polar(v.co)[0] * ARC, v.co.z)) for v in f.verts])

    region = [f for f in bm.faces if all(near(v) for v in f.verts)]
    usual = 1.0 if sum(flat_area(f) > 0 for f in region) > len(region) / 2 else -1.0
    grew = True
    while grew:
        grew = False
        for f in {f for v in fin for f in v.link_faces}:
            if flat_area(f) * usual < 0 and not all(v in fin for v in f.verts):
                fin.update(f.verts)
                grew = True

    # Cut each edge leaving the flipper where it meets the skin, join the
    # cuts across each face, and delete everything beyond.
    cut = set()
    for e in [e for e in bm.edges if (e.verts[0] in fin) != (e.verts[1] in fin)]:
        a, b = e.verts if e.verts[0] in fin else (e.verts[1], e.verts[0])
        t = (proud[a] - CUT) / (proud[a] - proud[b]) if proud[a] != proud[b] else 0.5
        _, nv = bmesh.utils.edge_split(e, a, min(max(t, 0.25), 0.75))  # no slivers
        cut.add(nv)
    for f in list({f for v in cut for f in v.link_faces}):
        if not f.is_valid:
            continue
        cuts = [loop.vert for loop in f.loops if loop.vert in cut]
        if len(cuts) == 2:
            bmesh.ops.connect_verts(bm, verts=cuts)
        elif len(cuts) == 4:  # a saddle: pair them up in order round the face
            bmesh.ops.connect_verts(bm, verts=cuts[:2])
            bmesh.ops.connect_verts(bm, verts=cuts[2:])
    on_fin = fin | cut
    doomed = [f for f in bm.faces if any(v in fin for v in f.verts) and all(v in on_fin for v in f.verts)]
    skin_uv = texture.typical_uv(
        [lp[uv].uv for v in cut for lp in v.link_loops if lp.face not in set(doomed)]
    )
    bmesh.ops.delete(bm, geom=doomed, context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.is_valid and not v.link_faces], context="VERTS")

    loops = _order_loops([e for e in bm.edges if e.is_boundary and e.verts[0].co.x * sign > 0])
    hole = max(loops, key=len)

    # Fill the hole: Delaunay in the skin's angle/height coordinates with
    # evenly spaced points inside, then ease the patch and a band of skin
    # round it into one smooth surface (how proud each point stands of the
    # modelled skin, solved as a harmonic field with the band's edge held).
    outline = [Vector((body.polar(v.co)[0] * ARC, v.co.z)) for v in hole]
    if _signed_area(outline) < 0:
        hole.reverse()
        outline.reverse()
    n = len(outline)
    spacing = float(np.median([(hole[i].co - hole[(i + 1) % n].co).length for i in range(n)]))
    inside = _grid_inside(outline, spacing)
    coords, _, tris, orig, _, _ = delaunay_2d_cdt(
        outline + inside, [(i, (i + 1) % n) for i in range(n)], [list(range(n))], 1, 1e-9
    )
    verts = [hole[src[0]] if src and src[0] < n else bm.verts.new(body.point(p.x / ARC, p.y)) for p, src in zip(coords, orig)]
    patch = [bm.faces.new([verts[i] for i in tri]) for tri in tris]
    centre = patch[0].calc_center_median()
    patch[0].normal_update()
    if patch[0].normal.dot(Vector((centre.x, centre.y, 0))) < 0:
        for f in patch:
            f.normal_flip()
    for f in patch:
        f.smooth = True
        for lp in f.loops:
            lp[uv].uv = skin_uv

    free = {v for f in patch for v in f.verts}
    frontier = set(hole)
    for _ in range(BAND):
        frontier = {e.other_vert(v) for v in frontier for e in v.link_edges} - free
        free |= frontier
    for v, (offset,) in _harmonic(list(free), lambda w: [body.proud(w.co)]).items():
        th, z = body.polar(v.co)
        v.co = body.point(th, z, offset)

    zs = [v.co.z for v in hole]
    print(
        f"flipper {sign:+d}: removed {len(fin)} verts (z {min(zs):.2f}..{max(zs):.2f}), "
        f"patch {len(patch)} tris, holes {[len(lp) for lp in loops]}"
    )
    return skin_uv


# --------------------------------------------------------------------------
# The new arm
# --------------------------------------------------------------------------


def _profile():
    """The arm's outline along its length, (distance, radius) pairs from
    the shoulder end to the tip: the upper convex hull of CIRCLES, resampled
    evenly by arc length."""
    pts = []
    for c, r in CIRCLES:
        for a in np.linspace(0, math.pi, 181):
            pts.append((c - r * math.cos(a), r * math.sin(a)))
    pts.sort()
    hull = []
    for p in pts:  # upper hull (monotone chain)
        while len(hull) >= 2:
            (x1, y1), (x2, y2) = hull[-2], hull[-1]
            if (x2 - x1) * (p[1] - y1) - (y2 - y1) * (p[0] - x1) >= 0:
                hull.pop()
            else:
                break
        hull.append(p)
    hull = np.array(hull)
    seg = np.linalg.norm(np.diff(hull, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)])
    samples = np.linspace(0, s[-1], RINGS + 1)
    t = np.interp(samples, s, hull[:, 0])
    r = np.interp(samples, s, hull[:, 1])
    r[0] = r[-1] = 0.0
    return t, r


def _flatness(t):
    """Thickness / width of the arm's cross-section at distance t: round over
    the shoulder ball (so it turns in place), flat along the flipper, easing
    rounder at the tip."""
    ease = lambda e0, e1, x: (lambda u: u * u * (3 - 2 * u))(min(max((x - e0) / (e1 - e0), 0.0), 1.0))  # noqa: E731
    flat = 1 - (1 - FLAT) * ease(0.0, 0.12, t)
    return flat + (TIP_ROUND - FLAT) * ease(0.3, CIRCLES[-1][0] + CIRCLES[-1][1], t)


def _frame(sign, tilt):
    """Arm axis (down and out by `tilt` radians), its outward normal in the
    body's front plane, and front-to-back."""
    axis = Vector((sign * math.sin(tilt), 0, -math.cos(tilt)))
    out = Vector((sign * math.cos(tilt), 0, math.sin(tilt)))
    return axis, out, Vector((0, 1, 0))


def _rings(pivot, axis, out, across):
    t, r = _profile()
    phis = np.linspace(0, 2 * math.pi, SEGMENTS, endpoint=False)
    rings = []
    for tk, rk in zip(t, r):
        k = _flatness(tk)
        centre = pivot + axis * float(tk)
        if rk == 0:
            rings.append((float(tk), [centre]))
            continue
        rings.append(
            (
                float(tk),
                [centre + out * float(rk * k * math.cos(p)) + across * float(rk * math.sin(p)) for p in phis],
            )
        )
    return rings


def _pivot(body, sign):
    """The shoulder: on the side of the body at SHOULDER_Z."""
    radius = body.radius(0.0, SHOULDER_Z) - SHOULDER_INSET
    return Vector((sign * radius, 0.0, SHOULDER_Z))


def _fit_tilt(body, sign, pivot):
    """Hang the arm as close to the body as it can without pressing into
    it: the smallest tilt out from vertical (radians) where the hanging part
    (from its broadest point down; above that it grows out of the shoulder)
    clears the belly by CLEARANCE."""
    for tilt_deg in np.arange(4.0, 60.0, 0.5):
        tilt = math.radians(tilt_deg)
        gap = min(
            body.proud(p)
            for tk, ring in _rings(pivot, *_frame(sign, tilt))
            if tk >= CIRCLES[1][0]
            for p in ring
        )
        if gap >= CLEARANCE:
            break
    print(f"arm {sign:+d}: needs tilt {tilt_deg:.1f}° (gap {gap * 1000:.0f} mm)")
    return tilt


def _add_arm(bm, uv, arm_layer, t_layer, sign, pivot, tilt, skin_uv):
    axis, out, across = _frame(sign, tilt)
    rings = _rings(pivot, axis, out, across)
    made = []
    for tk, ring in rings:
        vs = [bm.verts.new(p) for p in ring]
        for v in vs:
            v[arm_layer] = sign
            v[t_layer] = tk
        made.append(vs)
    faces = []
    for a, b in zip(made, made[1:]):
        if len(a) == 1:
            faces += [bm.faces.new((a[0], b[(j + 1) % SEGMENTS], b[j])) for j in range(SEGMENTS)]
        elif len(b) == 1:
            faces += [bm.faces.new((a[j], a[(j + 1) % SEGMENTS], b[0])) for j in range(SEGMENTS)]
        else:
            faces += [bm.faces.new((a[j], a[(j + 1) % SEGMENTS], b[(j + 1) % SEGMENTS], b[j])) for j in range(SEGMENTS)]
    # Outward normals: compare a mid-arm face with the direction off the axis.
    mid = faces[len(faces) // 2]
    mid.normal_update()
    c = mid.calc_center_median()
    off_axis = (c - pivot) - axis * (c - pivot).dot(axis)
    if mid.normal.dot(off_axis) < 0:
        for f in faces:
            f.normal_flip()
    for f in faces:
        f.smooth = True
        for lp in f.loops:
            lp[uv].uv = skin_uv

    length = CIRCLES[-1][0] + CIRCLES[-1][1]
    print(f"arm {sign:+d}: pivot {tuple(round(c, 3) for c in pivot)}, tilt {math.degrees(tilt):.1f}°, {len(faces)} faces")
    return Arm(pivot=pivot, axis=axis, length=length, wrist=WRIST)


# --------------------------------------------------------------------------
# Helpers
# --------------------------------------------------------------------------


def _harmonic(free, fixed_value):
    """Solve a discrete Laplace equation over the `free` vertices: each ends
    up the average of its neighbours, with neighbours outside `free` held at
    fixed_value(vertex) (a list of numbers). Returns {vertex: values}."""
    index = {v: i for i, v in enumerate(free)}
    a = np.zeros((len(free), len(free)))
    b = None
    for v, i in index.items():
        for e in v.link_edges:
            w = e.other_vert(v)
            a[i, i] += 1
            if w in index:
                a[i, index[w]] -= 1
            else:
                value = np.asarray(fixed_value(w), dtype=np.float64)
                if b is None:
                    b = np.zeros((len(free), len(value)))
                b[i] += value
    return dict(zip(free, np.linalg.solve(a, b)))


def _order_loops(edges):
    nbrs = defaultdict(list)
    for e in edges:
        a, b = e.verts
        nbrs[a].append(b)
        nbrs[b].append(a)
    loops, seen = [], set()
    for start in nbrs:
        if start in seen:
            continue
        loop, prev, cur = [start], None, start
        seen.add(start)
        while True:
            nxt = [w for w in nbrs[cur] if w is not prev and w not in seen]
            if not nxt:
                break
            prev, cur = cur, nxt[0]
            loop.append(cur)
            seen.add(cur)
        loops.append(loop)
    return loops


def _signed_area(poly):
    return 0.5 * sum(a.x * b.y - b.x * a.y for a, b in zip(poly, poly[1:] + poly[:1]))


def _grid_inside(poly, spacing):
    """Evenly spaced points inside `poly`, kept clear of its edges."""
    xs = [p.x for p in poly]
    ys = [p.y for p in poly]
    pts = []
    y = min(ys) + spacing * 0.5
    row = 0
    while y < max(ys):
        x = min(xs) + spacing * (0.5 if row % 2 else 0.0)
        while x < max(xs):
            p = Vector((x, y))
            if _inside(p, poly) and _clearance(p, poly) > spacing * 0.6:
                pts.append(p)
            x += spacing
        y += spacing * 0.866
        row += 1
    return pts


def _inside(p, poly):
    hit = False
    for a, b in zip(poly, poly[1:] + poly[:1]):
        if (a.y > p.y) != (b.y > p.y):
            x = a.x + (p.y - a.y) * (b.x - a.x) / (b.y - a.y)
            if x > p.x:
                hit = not hit
    return hit


def _clearance(p, poly):
    best = float("inf")
    for a, b in zip(poly, poly[1:] + poly[:1]):
        ab = b - a
        t = 0.0 if ab.length_squared == 0 else max(0.0, min(1.0, (p - a).dot(ab) / ab.length_squared))
        best = min(best, (a + ab * t - p).length)
    return best


class _Texture:
    def __init__(self, image):
        self.w, self.h = image.size
        self.px = np.array(image.pixels[:], dtype=np.float32).reshape(self.h, self.w, image.channels)[..., :3]

    def colour(self, uv):
        x = min(self.w - 1, max(0, int(uv.x * self.w)))
        y = min(self.h - 1, max(0, int(uv.y * self.h)))
        return self.px[y, x]

    def typical_uv(self, uvs):
        """The UV whose colour is closest to the median colour of `uvs`."""
        cols = np.array([self.colour(u) for u in uvs])
        med = np.median(cols, axis=0)
        i = int(np.argmin(((cols - med) ** 2).sum(-1)))
        return uvs[i].copy()
