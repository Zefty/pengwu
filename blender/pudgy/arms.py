"""
Rebuild Pengwu's flippers.

The source model's flippers are bumps on the sides of the body, fused to it
along their whole length, so they can't move like arms: lifting one either
stretches a web of skin or, cut free, leaves a raw edge and a hole. This
replaces them:

1. Model the body's skin under each flipper: per height slice, the body's
   radius as a smooth function of the angle around it, fitted to the skin
   in front of and behind the flipper.
2. Remove the flipper and fill the body with smooth skin on that model: an
   evenly triangulated patch, eased into the skin round it.
3. Build a new flipper in its place, like a Pudgy Penguins plush's: one
   solid, chunky lobe, broad where it meets the body and quickly tapering
   to a soft, rounded tip. Its top runs down the body just under the skin
   and sweeps out, so it leaves the body at a grazing angle; near the skin
   it is shaded like the skin. It grows out of the body rather than sitting
   on it, with no rim or outline.

The flipper is its own piece, so it lifts clear without stretching the
body. The rig (rig_pudgy.py) swings it whole about a pivot under the
shoulder; only its buried top turns half as far, so it stays buried whatever
the flipper does.

Flipper vertices carry an int attribute "arm" (+1 left, -1 right) and a
float "arm_t" (distance along the flipper from the shoulder pivot) for
skinning; remodel_arms() returns points along each one and where its buried
top lets go, for the rig's bones and weights.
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

# --- New flipper (model units; the penguin is ~1.9 tall) ---------------------

SHOULDER_Z = 0.12  # the shoulder's height, just under the neck
# Up in the shoulder the flipper runs down the body just under its skin (its
# outer face TUCK under it, TOP_ANGLE out from vertical), then sweeps out to
# hang over SWEEP (distances along it from the shoulder). So it leaves the
# body at a grazing angle and grows out of it, with no rim.
TUCK = 0.006
TOP_ANGLE = 12.0
SWEEP = (0.0, 0.15)
# The flipper's outline seen from the side: circles (distance along it,
# half-width) wrapped smoothly. A plush flipper: broad at the shoulder
# (~0.36 across), short, with a blunt tip. The first circle sits well up
# inside the body, so the flipper is already full where it comes out.
OUTLINE = ((-0.2, 0.15), (0.12, 0.18), (0.4, 0.095))
FLAT = 0.72  # thickness / width: puffy, like a stuffed toy's
ROOT_FLAT = 0.62  # ... a touch flatter where it comes out of the shoulder,
ROOT_END = 0.2  # so it leaves the body at a graze, full by here
TIP_ROUND = 0.9  # ... and rounder still at the tip
INNER = 0.4  # the inside face is much flatter, like a plush's against its body
# The flipper hangs as close as it can with its tip (from CLEAR_FROM along
# it) CLEARANCE off the belly; above that it presses into the body at rest,
# like the original flipper's base, and comes away as it lifts.
CLEAR_FROM = 0.38
CLEARANCE = 0.004
RINGS, SEGMENTS = 48, 28
# The flipper's buried top turns with a shoulder bone that goes half as far
# as the flipper, so it stays buried, and blends into the flipper's own turn
# over BEND (distances along it), all inside the body: everything that shows
# moves as one solid piece.
BEND = (-0.12, 0.0)
# Up at the shoulder the flipper is shaded like the skin within BLEND of it
# (its normals ease into the body's), so it grows out of the shoulder with
# no outline: normals facing at least FACING like the skin's (a dot product
# range) take part, and the blend fades out over BLEND_TO along the flipper,
# so lower down its crease against the belly still draws its outline.
BLEND = 0.1
FACING = (-0.4, 0.2)
BLEND_TO = (0.06, 0.18)


@dataclass
class Arm:
    """Points on a flipper's centre line at rest, for the rig's bones."""

    pivot: Vector  # shoulder: where the flipper swings from
    mid: Vector  # its broadest point (the shoulder bone's tail)
    tip: Vector
    bend: tuple  # BEND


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

    def normal(self, co):
        """The skin's outward normal nearest `co` (the gradient of proud)."""
        e = 1e-4
        steps = (Vector((e, 0, 0)), Vector((0, e, 0)), Vector((0, 0, e)))
        return Vector([self.proud(co + d) - self.proud(co - d) for d in steps]).normalized()


def remodel_arms(mesh_obj, image):
    """Replace both flippers (see module docstring). `image` is the colour
    texture, used to colour the new skin and arms. Returns {"L"/"R": Arm}."""
    bm = bmesh.new()
    bm.from_mesh(mesh_obj.data)
    uv = bm.loops.layers.uv.active
    arm_layer = bm.verts.layers.int.new("arm")
    t_layer = bm.verts.layers.float.new("arm_t")
    skin_uv = _deep_blue_uv(image)
    co = np.array([v.co[:] for v in bm.verts])
    sides = (("L", 1), ("R", -1))
    bodies = {side: BodySide(co, sign) for side, sign in sides}
    for side, sign in sides:
        _remove_flipper(bm, uv, bodies[side], sign, skin_uv)
    pivots = {side: _pivot(bodies[side], sign) for side, sign in sides}
    # One hang for both arms (the body isn't quite symmetrical): the larger
    # of the two, so neither presses into the belly.
    hang = max(_fit_hang(bodies[side], sign, pivots[side]) for side, sign in sides)
    arms = {
        side: _add_arm(bm, uv, arm_layer, t_layer, sign, pivots[side], hang, skin_uv)
        for side, sign in sides
    }
    bm.to_mesh(mesh_obj.data)
    bm.free()
    mesh_obj.data.update()
    _blend_normals(mesh_obj.data, {sign: bodies[side] for side, sign in sides})
    return arms


# --------------------------------------------------------------------------
# Removing the old flipper
# --------------------------------------------------------------------------


def _remove_flipper(bm, uv, body, sign, skin_uv):
    """Delete the flipper and fill the hole with skin, coloured from the
    texel at `skin_uv`."""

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


# --------------------------------------------------------------------------
# The new arm
# --------------------------------------------------------------------------


def _profile():
    """The arm's outline along its length, (distance, half-width) pairs from
    the shoulder end to the tip: the upper convex hull of OUTLINE, resampled
    evenly by arc length."""
    pts = []
    for c, r in OUTLINE:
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


def _ease(e0, e1, x):
    u = np.clip((np.asarray(x, dtype=np.float64) - e0) / (e1 - e0), 0.0, 1.0)
    return u * u * (3 - 2 * u)


def _roundness(t):
    """Thickness / width of the arm's cross-section at distance t: ROOT_FLAT
    where it leaves the shoulder, FLAT along the flipper, rounder at the
    tip."""
    k = ROOT_FLAT + (FLAT - ROOT_FLAT) * float(_ease(0.0, ROOT_END, t))
    return k + (TIP_ROUND - k) * float(_ease(OUTLINE[1][0] + 0.15, OUTLINE[-1][0] + OUTLINE[-1][1], t))


class _CentreLine:
    """The arm's centre line, in the body's front plane through the
    shoulder: along the neck at TOP_ANGLE, sweeping out to `hang` (radians
    from vertical) over SWEEP. Distance along it from the shoulder pivot ->
    point, tangent (towards the tip) and outward normal."""

    def __init__(self, sign, pivot, hang):
        self.sign, self.pivot = sign, pivot
        top = math.radians(TOP_ANGLE)
        self.ts = np.linspace(OUTLINE[0][0] - OUTLINE[0][1], OUTLINE[-1][0] + OUTLINE[-1][1], 4001)
        self.phi = top + (hang - top) * _ease(SWEEP[0], SWEEP[1], self.ts)
        # Integrate the direction from the pivot (t = 0) both ways.
        step = np.diff(self.ts)
        out = np.concatenate([[0], np.cumsum(0.5 * (np.sin(self.phi[1:]) + np.sin(self.phi[:-1])) * step)])
        down = np.concatenate([[0], np.cumsum(0.5 * (np.cos(self.phi[1:]) + np.cos(self.phi[:-1])) * step)])
        self.out = out - np.interp(0.0, self.ts, out)
        self.down = down - np.interp(0.0, self.ts, down)

    def at(self, t):
        h = float(np.interp(t, self.ts, self.out))
        d = float(np.interp(t, self.ts, self.down))
        phi = float(np.interp(t, self.ts, self.phi))
        s = self.sign
        centre = self.pivot + Vector((s * h, 0.0, -d))
        tangent = Vector((s * math.sin(phi), 0.0, -math.cos(phi)))
        normal = Vector((s * math.cos(phi), 0.0, math.sin(phi)))
        return centre, tangent, normal


def _rings(line):
    """Cross-sections along the arm: front to back, an ellipse's width;
    along the centre line's outward normal, flattened, and flatter still on
    the inside (towards the body)."""
    t, r = _profile()
    across = Vector((0, 1, 0))
    phis = np.linspace(0, 2 * math.pi, SEGMENTS, endpoint=False)
    rings = []
    for tk, rk in zip(t, r):
        centre, _, normal = line.at(float(tk))
        if rk == 0:
            rings.append((float(tk), [centre]))
            continue
        k = _roundness(tk)
        ring = []
        for p in phis:
            u = rk * k * math.cos(p)
            ring.append(centre + normal * float(u if u > 0 else u * INNER) + across * float(rk * math.sin(p)))
        rings.append((float(tk), ring))
    return rings


def _thickness(t):
    """Half the arm's thickness at distance t along it."""
    t_, r_ = _profile()
    return float(np.interp(t, t_, r_)) * _roundness(t)


def _pivot(body, sign):
    """The shoulder pivot, at SHOULDER_Z, deep enough under the skin that
    the arm's outer face runs TUCK under it there."""
    top = math.radians(TOP_ANGLE)
    radius = body.radius(0.0, SHOULDER_Z) - TUCK - _thickness(0.0) * math.cos(top)
    return Vector((sign * radius, 0.0, SHOULDER_Z))


def _fit_hang(body, sign, pivot):
    """Hang the arm as close to the body as it can: the smallest angle out
    from vertical (radians) where its lower part clears the belly (see
    CLEAR_FROM)."""
    for hang_deg in np.arange(10.0, 60.0, 0.5):
        hang = math.radians(hang_deg)
        gap = min(
            body.proud(p)
            for tk, ring in _rings(_CentreLine(sign, pivot, hang))
            if tk >= CLEAR_FROM
            for p in ring
        )
        if gap >= CLEARANCE:
            break
    print(f"arm {sign:+d}: needs hang {hang_deg:.1f}° (gap {gap * 1000:.0f} mm)")
    return hang


def _add_arm(bm, uv, arm_layer, t_layer, sign, pivot, hang, skin_uv):
    line = _CentreLine(sign, pivot, hang)
    made = []
    for tk, ring in _rings(line):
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
    # Outward normals: compare a mid-arm face with the direction off the
    # centre line.
    mid = faces[len(faces) // 2]
    mid.normal_update()
    c = mid.calc_center_median()
    centre, tangent, _ = line.at(float(np.mean([v[t_layer] for v in mid.verts])))
    off_axis = (c - centre) - tangent * (c - centre).dot(tangent)
    if mid.normal.dot(off_axis) < 0:
        for f in faces:
            f.normal_flip()
    for f in faces:
        f.smooth = True
        for lp in f.loops:
            lp[uv].uv = skin_uv

    length = OUTLINE[-1][0] + OUTLINE[-1][1]
    print(f"arm {sign:+d}: pivot {tuple(round(c, 3) for c in pivot)}, hang {math.degrees(hang):.1f}°, {len(faces)} faces")
    return Arm(pivot=pivot, mid=line.at(OUTLINE[1][0])[0], tip=line.at(length)[0], bend=BEND)


def _blend_normals(mesh, bodies):
    """Shade the arms like the body where they come out of it (see BLEND):
    arm normals within BLEND of the skin ease towards the skin's, as custom
    normals. Everything else keeps the normals it has."""
    n = len(mesh.vertices)
    side = np.zeros(n, dtype=np.int32)
    mesh.attributes["arm"].data.foreach_get("value", side)
    co = np.zeros(n * 3)
    mesh.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    loops = np.zeros(len(mesh.loops), dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", loops)
    corner = np.zeros(len(mesh.loops) * 3)
    mesh.corner_normals.foreach_get("vector", corner)
    corner = corner.reshape(-1, 3)
    vertex = np.zeros(n * 3)
    mesh.vertices.foreach_get("normal", vertex)
    vertex = vertex.reshape(-1, 3)
    along = np.zeros(n, dtype=np.float32)
    mesh.attributes["arm_t"].data.foreach_get("value", along)
    blended = 0
    for i in np.nonzero(side)[0]:
        body = bodies[int(side[i])]
        p = Vector(co[i].tolist())
        d = body.proud(p)
        if d > BLEND:
            continue
        mine = Vector(vertex[i].tolist())
        skin = body.normal(p)
        w = (1 - float(_ease(0.0, BLEND, d))) * float(_ease(*FACING, mine.dot(skin)))
        w *= 1 - float(_ease(*BLEND_TO, along[i]))
        vertex[i] = np.array(mine.lerp(skin, w).normalized())
        blended += w > 0
    arm_corner = side[loops] != 0
    corner[arm_corner] = vertex[loops[arm_corner]]
    mesh.normals_split_custom_set([tuple(c) for c in corner])
    print(f"arms: shaded {blended} vertices like the skin round them")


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


def _deep_blue_uv(image):
    """The UV of a texel deep inside the texture's largest patch of body
    blue, for the new skin and arms: far from any other colour, so it stays
    that blue in every mip level however small the penguin is drawn."""
    w, h = image.size
    px = np.array(image.pixels[:], dtype=np.float32).reshape(h, w, image.channels)
    blue = (px[..., 2] - px[..., 0] > 0.25) & (px[..., 2] > 0.8)
    while True:  # peel the edges off until the last texels standing
        inner = blue.copy()
        inner[1:] &= blue[:-1]
        inner[:-1] &= blue[1:]
        inner[:, 1:] &= blue[:, :-1]
        inner[:, :-1] &= blue[:, 1:]
        inner[[0, -1], :] = False
        inner[:, [0, -1]] = False
        if not inner.any():
            break
        blue = inner
    ys, xs = np.nonzero(blue)
    y, x = int(ys[len(ys) // 2]), int(xs[len(ys) // 2])
    print(f"skin colour: texel ({x}, {y}) = {tuple(round(float(c) * 255) for c in px[y, x, :3])}")
    return Vector(((x + 0.5) / w, (y + 0.5) / h))
