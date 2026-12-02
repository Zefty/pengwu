"""
Pad the colour texture so its painted islands don't bleed at their edges.

The atlas is white wherever no UV triangle lands. The GPU draws a small
penguin from the texture's smaller mip levels, which average texels across
each island's edge, so every UV seam showed as a faint white line (most
visibly down his back). Filling each texel no triangle covers with the
colour of the nearest one that is covered (what bakers call a margin) keeps
every mip level the island's own colour at its edges.
"""

import tempfile
from pathlib import Path

import numpy as np


def pad_texture(mesh, image):
    """Fill the texels of `image` that `mesh`'s UVs don't cover from their
    nearest covered texel, and save it where the glTF exporter will read it."""
    w, h = image.size
    px = np.array(image.pixels[:], dtype=np.float32).reshape(h, w, image.channels)
    covered = _covered(mesh, w, h)
    ys, xs = _nearest(covered)
    image.pixels.foreach_set(px[ys, xs].ravel())
    # Saved to a file of its own so the exporter can't fall back to the
    # unpadded original on disk.
    path = Path(tempfile.mkdtemp()) / f"{Path(image.filepath).stem or image.name}.png"
    image.filepath_raw = str(path)
    image.file_format = "PNG"
    image.save()
    print(f"texture: padded {int((~covered).sum())} of {w * h} texels")


def _covered(mesh, w, h):
    """Texels whose centres lie inside some UV triangle of `mesh`."""
    mesh.calc_loop_triangles()
    n = len(mesh.loop_triangles)
    loops = np.zeros(n * 3, dtype=np.int32)
    mesh.loop_triangles.foreach_get("loops", loops)
    data = mesh.uv_layers.active.data
    uv = np.zeros(len(data) * 2, dtype=np.float64)
    data.foreach_get("uv", uv)
    tris = uv.reshape(-1, 2)[loops].reshape(n, 3, 2) * (w, h)
    covered = np.zeros((h, w), dtype=bool)
    for (ax, ay), (bx, by), (cx, cy) in tris:
        area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
        if abs(area) < 1e-12:
            continue
        x0 = max(int(np.floor(min(ax, bx, cx))), 0)
        x1 = min(int(np.ceil(max(ax, bx, cx))), w - 1)
        y0 = max(int(np.floor(min(ay, by, cy))), 0)
        y1 = min(int(np.ceil(max(ay, by, cy))), h - 1)
        if x1 < x0 or y1 < y0:
            continue
        x = np.arange(x0, x1 + 1)[None, :] + 0.5
        y = np.arange(y0, y1 + 1)[:, None] + 0.5
        s = 1.0 if area > 0 else -1.0
        inside = (
            (((bx - x) * (cy - y) - (by - y) * (cx - x)) * s >= 0)
            & (((cx - x) * (ay - y) - (cy - y) * (ax - x)) * s >= 0)
            & (((ax - x) * (by - y) - (ay - y) * (bx - x)) * s >= 0)
        )
        covered[y0 : y1 + 1, x0 : x1 + 1] |= inside
    return covered


def _nearest(covered):
    """For every texel, the (row, column) of the nearest covered texel, by
    jump flooding: log2(size) passes, each looking a halving step away."""
    h, w = covered.shape
    far = np.int64(1 << 20)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.int64)
    sy = np.where(covered, yy, far)
    sx = np.where(covered, xx, far)
    step = 1 << (max(h, w) - 1).bit_length()
    while step > 1:
        step //= 2
        for dy in (-step, 0, step):
            for dx in (-step, 0, step):
                if dy == 0 and dx == 0:
                    continue
                cy = np.full((h, w), far)
                cx = np.full((h, w), far)
                dst = (slice(max(-dy, 0), h - max(dy, 0)), slice(max(-dx, 0), w - max(dx, 0)))
                src = (slice(max(dy, 0), h - max(-dy, 0)), slice(max(dx, 0), w - max(-dx, 0)))
                cy[dst] = sy[src]
                cx[dst] = sx[src]
                closer = (cy - yy) ** 2 + (cx - xx) ** 2 < (sy - yy) ** 2 + (sx - xx) ** 2
                sy = np.where(closer, cy, sy)
                sx = np.where(closer, cx, sx)
    return sy, sx
