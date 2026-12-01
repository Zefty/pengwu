"""
Free Pengwu's flippers from his body.

In the source model each flipper is a bump on the side of the body, fused
along its whole length, so lifting it stretches a web of skin. This rebuilds
the junction the way you would by hand:

1. Model the body's skin under each flipper: per height slice, the body's
   radius as a smooth function of the angle around it, fitted to the skin in
   front of and behind the flipper and interpolated across it.
2. Cut the flipper off where it rises out of that skin, in the crease, with
   any part of its edge that curls under into a crevice going with it.
3. Fill the body with a clean, evenly triangulated patch (Delaunay in the
   skin's angle/height coordinates), shaped smoothly from its outline.
4. Close the flipper with an inner face of the same shape and a crisp edge.

Nothing that shows with the arms down moves: every original vertex keeps
its position and the normal it was modelled with (custom normals), so at
rest the model renders exactly as before. What does change is what a
raised arm reveals, so that's a corrective shape: "open.L" / "open.R" relax
the patch and a band of skin round it into one smooth surface (no lip where
the flipper used to ease into the body), and the site blends each in by how
far that arm is raised.

The flipper's vertices are marked in an int attribute "fin" (+1 left, -1
right) for skinning.
"""

import math
from collections import defaultdict

import bmesh
import numpy as np
from mathutils import Vector
from mathutils.geometry import delaunay_2d_cdt

WEDGE = math.radians(28)  # the flipper's half-width around the body, with margin
REACH = math.radians(75)  # how far round the body the skin is sampled for the fit
Z_RANGE = (-0.64, 0.36)  # heights the fit covers; the flippers sit within
CUT = 0.006  # cut where the flipper stands this proud of the skin (fit noise ~3 mm)
FIN_TOP = 0.16  # the shoulder: above this the bulge blends into the neck and stays
BAND = 3  # rings of skin round each opening that smooth out as the arm lifts
ARC = 0.5  # body radius, to turn angles into distances for triangulating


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


def free_flippers(mesh_obj, image):
    """Cut both flippers free (see module docstring). `image` is the colour
    texture, used to pick the skin colour for the new faces."""
    bm = bmesh.new()
    bm.from_mesh(mesh_obj.data)
    uv = bm.loops.layers.uv.active
    layers = _Layers(bm)
    bm.normal_update()
    for v in bm.verts:
        v[layers.normal] = v.normal
    co = np.array([v.co[:] for v in bm.verts])
    texture = _Texture(image)
    for sign in (1, -1):
        _free_one(bm, uv, layers, BodySide(co, sign), sign, texture)
    bm.to_mesh(mesh_obj.data)
    bm.free()
    mesh_obj.data.update()
    _keep_seam_normals(mesh_obj.data)
    _add_open_shapes(mesh_obj)


def _add_open_shapes(mesh_obj):
    """Shape keys "open.L" / "open.R" from the open positions (see
    _open_shape)."""
    mesh = mesh_obj.data
    target = mesh.attributes["open_co"].data
    side = mesh.attributes["open_side"].data
    mesh_obj.shape_key_add(name="Basis", from_mix=False)
    for name, sign in (("open.L", 1), ("open.R", -1)):
        key = mesh_obj.shape_key_add(name=name, from_mix=False)
        key.value = 0.0  # closed until the site lifts an arm
        for i, point in enumerate(key.data):
            if side[i].value == sign:
                point.co = target[i].vector
    for name in ("open_co", "open_side"):
        mesh.attributes.remove(mesh.attributes[name])


class _Layers:
    def __init__(self, bm):
        self.fin = bm.verts.layers.int.new("fin")  # +1 / -1 on each flipper
        self.normal = bm.verts.layers.float_vector.new("kept_normal")  # see below
        self.inner = bm.faces.layers.int.new("inner")  # a flipper's new inner face
        self.open = bm.verts.layers.float_vector.new("open_co")  # see _open_shape
        self.side = bm.verts.layers.int.new("open_side")  # which arm opens it


def _keep_seam_normals(mesh):
    """Shade with the normals worked out during the surgery: every original
    vertex keeps the normal it was modelled with (so with the arm down the
    cut can't show); the body's new skin and the flipper's inner face are
    shaded from their own shape."""
    normals = [tuple(c.vector) for c in mesh.corner_normals]
    inner = mesh.attributes["inner"].data
    kept = mesh.attributes["kept_normal"].data
    for poly in mesh.polygons:
        if inner[poly.index].value:
            continue
        for li in poly.loop_indices:
            n = Vector(kept[mesh.loops[li].vertex_index].vector)
            if n.length_squared > 0.5:
                normals[li] = tuple(n.normalized())
    mesh.normals_split_custom_set(normals)
    for name in ("inner", "kept_normal"):
        mesh.attributes.remove(mesh.attributes[name])


def _free_one(bm, uv, layers, body, sign, texture):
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
    # that lip sits close to the skin and folds back over itself. Those
    # faces go with the flipper, or they'd be left on the body as a dark
    # crescent. A fold shows as a face that flips over when flattened into
    # the skin's angle/height coordinates.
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

    # 1. Split each edge leaving the flipper where it meets the skin...
    cut = set()
    for e in [e for e in bm.edges if (e.verts[0] in fin) != (e.verts[1] in fin)]:
        a, b = e.verts if e.verts[0] in fin else (e.verts[1], e.verts[0])
        t = (proud[a] - CUT) / (proud[a] - proud[b]) if proud[a] != proud[b] else 0.5
        t = min(max(t, 0.25), 0.75)  # kept off the ends: no sliver triangles
        na, nb = Vector(a[layers.normal]), Vector(b[layers.normal])
        _, nv = bmesh.utils.edge_split(e, a, t)
        nv[layers.normal] = na.lerp(nb, t).normalized()
        proud[nv] = CUT
        cut.add(nv)

    # 2. ...and join those points across each face they cross.
    odd = 0
    for f in list({f for v in cut for f in v.link_faces}):
        if not f.is_valid:
            continue
        ring = [loop.vert for loop in f.loops]
        cuts = [v for v in ring if v in cut]
        if len(cuts) == 2:
            bmesh.ops.connect_verts(bm, verts=cuts)
        elif len(cuts) == 4:  # a saddle: pair them up in order round the face
            bmesh.ops.connect_verts(bm, verts=cuts[:2])
            bmesh.ops.connect_verts(bm, verts=cuts[2:])
        elif cuts:
            odd += 1

    on_fin = fin | cut
    fin_faces = {f for f in bm.faces if any(v in fin for v in f.verts) and all(v in on_fin for v in f.verts)}
    mixed = sum(1 for f in bm.faces if any(v in fin for v in f.verts) and f not in fin_faces)
    seam = [e for e in bm.edges if len(e.link_faces) == 2 and (e.link_faces[0] in fin_faces) != (e.link_faces[1] in fin_faces)]
    bmesh.ops.split_edges(bm, edges=seam)

    def boundary_loops(on_fin_side):
        edges = [
            e
            for e in bm.edges
            if e.is_boundary and e.verts[0].co.x * sign > 0 and (e.link_faces[0] in fin_faces) == on_fin_side
        ]
        return _order_loops(edges)

    body_loops = boundary_loops(False)
    fin_loops = boundary_loops(True)
    body_loop = max(body_loops, key=len)
    fin_ring = {_key(v.co): v for loop in fin_loops for v in loop}

    # 3. Fill the body with a patch on the modelled skin (Delaunay in the
    #    skin's angle/height parameters, evenly spaced inside).
    params = [body.polar(v.co) for v in body_loop]
    outline = [Vector((th * ARC, z)) for th, z in params]
    if _signed_area(outline) < 0:
        body_loop.reverse()
        outline.reverse()
    n = len(outline)
    spacing = float(np.median([(body_loop[i].co - body_loop[(i + 1) % n].co).length for i in range(n)]))
    inside = _grid_inside(outline, spacing)
    coords, _, tris, orig, _, _ = delaunay_2d_cdt(outline + inside, [(i, (i + 1) % n) for i in range(n)], [list(range(n))], 1, 1e-9)
    verts = []
    for k, p in enumerate(coords):
        src = orig[k]
        if src and src[0] < n:
            verts.append(body_loop[src[0]])
        else:
            verts.append(bm.verts.new(body.point(p.x / ARC, p.y, CUT)))
    patch = [bm.faces.new([verts[i] for i in tri]) for tri in tris]
    # Face away from the body's axis.
    outward = Vector((patch[0].calc_center_median().x, patch[0].calc_center_median().y, 0))
    patch[0].normal_update()
    if patch[0].normal.dot(outward) < 0:
        for f in patch:
            f.normal_flip()

    # Each patch vertex's twin on the flipper, matched while they still
    # coincide: its own ring round the outline, new vertices inside.
    patch_verts = list({v for f in patch for v in f.verts})
    twin = {v: fin_ring.get(_key(v.co)) or bm.verts.new(v.co) for v in patch_verts}

    # 4. Shape and shade the patch from its outline, which (like all the
    #    original skin) stays exactly as modelled: how proud each point
    #    stands is interpolated smoothly (harmonic) from the outline inwards.
    outline_set = set(body_loop)
    interior = [v for v in patch_verts if v not in outline_set]
    for v, (offset,) in _harmonic(interior, lambda w: [body.proud(w.co)]).items():
        th, z = body.polar(v.co)
        v.co = body.point(th, z, offset)
    for v, t in twin.items():
        t.co = v.co.copy()
    _open_shape(body, patch_verts, body_loop, layers, sign)

    # 5. Close the flipper with an inner face of the same shape, facing in.
    inner = [bm.faces.new([twin[v] for v in reversed(f.verts)]) for f in patch]
    for f in inner:
        f[layers.inner] = 1
    for loop in fin_loops:
        for a, b in zip(loop, loop[1:] + loop[:1]):
            e = bm.edges.get((a, b))
            if e:
                e.smooth = False  # a crisp edge round the flipper's inside

    # Colour: the skin around each opening, as one texel (the islands around
    # the openings differ, so interpolating their UVs would smear the atlas).
    patch_set = set(patch)
    body_uv = texture.typical_uv([lp[uv].uv for v in body_loop for lp in v.link_loops if lp.face not in fin_faces and lp.face not in patch_set])
    fin_uv = texture.typical_uv([lp[uv].uv for loop in fin_loops for v in loop for lp in v.link_loops if lp.face in fin_faces])
    for faces, colour in ((patch, body_uv), (inner, fin_uv)):
        for f in faces:
            f.smooth = True
            for lp in f.loops:
                lp[uv].uv = colour

    for v in fin | {v for f in inner for v in f.verts}:
        if v.is_valid:
            v[layers.fin] = sign

    leftover = sum(1 for e in bm.edges if e.is_boundary and e.verts[0].co.x * sign > 0)
    zs = [v.co.z for v in body_loop]
    foot = [body.proud(v.co) for v in body_loop if v.co.z < FIN_TOP - 0.02]
    print(
        f"flipper {sign:+d}: {len(fin)} verts proud, cut z {min(zs):.2f}..{max(zs):.2f}, "
        f"patch {len(patch)} tris ({len(inside)} inside points), "
        f"rings body {[len(lp) for lp in body_loops]} fin {[len(lp) for lp in fin_loops]}, "
        f"mixed {mixed}, odd {odd}, open edges left {leftover}, "
        f"outline proud mean {np.mean(foot) * 1000:.1f} mm (max {np.max(foot) * 1000:.1f})"
    )


def _open_shape(body, patch_verts, outline, layers, sign):
    """Where the body's skin goes once the arm has lifted (a corrective shape
    key the site blends in by how far the arm is raised). With the arm down
    the mesh is exactly as modelled, including the lip where the flipper
    eased into the body; with it up that lip would ring the opening, so the
    patch and a band of skin round it relax into one smooth surface: how
    proud each point stands is solved as a harmonic field with the band's
    outer edge held."""
    free = set(patch_verts)
    frontier = set(outline)
    for _ in range(BAND):
        frontier = {e.other_vert(v) for v in frontier for e in v.link_edges} - free
        free |= frontier
    for v, (offset,) in _harmonic(list(free), lambda w: [body.proud(w.co)]).items():
        th, z = body.polar(v.co)
        v[layers.open] = body.point(th, z, offset)
        v[layers.side] = sign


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


def _key(co):
    return (round(co.x, 6), round(co.y, 6), round(co.z, 6))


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
