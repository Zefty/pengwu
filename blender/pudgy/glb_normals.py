"""
Give the "open" corrective shapes smooth normals in the exported GLB.

At rest the body keeps the normals it was modelled with (custom normals), so
the cut under each arm can't show. The glTF exporter derives each shape's
normals from those same custom normals, which carries the old lip's shading
into the opened skin as a faint ring. This rewrites each "open" target's
NORMAL deltas so that, fully open, the skin it moves (and the ring of skin
round that) shades from its actual shape: open normal minus rest normal.
Pure numpy, no Blender needed.
"""

import json
import struct
from pathlib import Path

import numpy as np

_DTYPES = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
_SIZES = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}
_MAGIC, _JSON, _BIN = 0x46546C67, 0x4E4F534A, 0x004E4942


class _Glb:
    def __init__(self, path):
        data = Path(path).read_bytes()
        magic, version, _ = struct.unpack_from("<III", data, 0)
        assert magic == _MAGIC and version == 2, "not a glTF 2 binary"
        json_len, json_type = struct.unpack_from("<II", data, 12)
        assert json_type == _JSON
        self.gltf = json.loads(data[20 : 20 + json_len])
        bin_at = 20 + json_len
        bin_len, bin_type = struct.unpack_from("<II", data, bin_at)
        assert bin_type == _BIN
        self.blob = bytearray(data[bin_at + 8 : bin_at + 8 + bin_len])

    def read(self, index):
        acc = self.gltf["accessors"][index]
        n, k = acc["count"], _SIZES[acc["type"]]
        dtype = np.dtype(_DTYPES[acc["componentType"]])
        out = np.zeros((n, k))
        if "bufferView" in acc:
            view = self.gltf["bufferViews"][acc["bufferView"]]
            stride = view.get("byteStride", dtype.itemsize * k)
            offset = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
            out = np.ndarray((n, k), dtype, self.blob, offset, (stride, dtype.itemsize)).astype(np.float64)
        sparse = acc.get("sparse")
        if sparse:
            m = sparse["count"]
            ind = sparse["indices"]
            ind_view = self.gltf["bufferViews"][ind["bufferView"]]
            rows = np.frombuffer(
                self.blob,
                _DTYPES[ind["componentType"]],
                m,
                ind_view.get("byteOffset", 0) + ind.get("byteOffset", 0),
            )
            val = sparse["values"]
            val_view = self.gltf["bufferViews"][val["bufferView"]]
            out[rows] = np.frombuffer(
                self.blob, dtype, m * k, val_view.get("byteOffset", 0) + val.get("byteOffset", 0)
            ).reshape(m, k)
        if acc.get("normalized") and dtype.kind in "iu":
            out /= np.iinfo(dtype).max
        return out

    def append(self, array):
        while len(self.blob) % 4:
            self.blob.append(0)
        views = self.gltf["bufferViews"]
        views.append({"buffer": 0, "byteOffset": len(self.blob), "byteLength": array.nbytes})
        self.blob += array.tobytes()
        return len(views) - 1

    def save(self, path):
        while len(self.blob) % 4:
            self.blob.append(0)
        self.gltf["buffers"][0]["byteLength"] = len(self.blob)
        text = json.dumps(self.gltf, separators=(",", ":")).encode()
        text += b" " * (-len(text) % 4)
        total = 12 + 8 + len(text) + 8 + len(self.blob)
        Path(path).write_bytes(
            struct.pack("<III", _MAGIC, 2, total)
            + struct.pack("<II", len(text), _JSON)
            + text
            + struct.pack("<II", len(self.blob), _BIN)
            + bytes(self.blob)
        )


def _vertex_normals(p, tris, weld):
    """Angle-weighted smooth normals (as Blender computes them), per welded
    vertex."""
    a, b, c = p[tris[:, 0]], p[tris[:, 1]], p[tris[:, 2]]
    face = np.cross(b - a, c - a)
    face /= np.maximum(np.linalg.norm(face, axis=1, keepdims=True), 1e-20)
    total = np.zeros((weld.max() + 1, 3))
    for corner, (u, v) in enumerate(((b - a, c - a), (c - b, a - b), (a - c, b - c))):
        cos = (u * v).sum(1) / np.maximum(np.linalg.norm(u, axis=1) * np.linalg.norm(v, axis=1), 1e-20)
        np.add.at(total, weld[tris[:, corner]], face * np.arccos(np.clip(cos, -1, 1))[:, None])
    return total / np.maximum(np.linalg.norm(total, axis=1, keepdims=True), 1e-20)


def smooth_open_normals(path, fin_bones=("flipper.L", "flipper.R", "hand.L", "hand.R")):
    glb = _Glb(path)
    g = glb.gltf
    mesh = next(m for m in g["meshes"] if m.get("extras", {}).get("targetNames"))
    assert len(mesh["primitives"]) == 1
    prim = mesh["primitives"][0]
    attrs = prim["attributes"]
    rest_p = glb.read(attrs["POSITION"])
    rest_n = glb.read(attrs["NORMAL"])
    tris = glb.read(prim["indices"]).astype(np.int64).reshape(-1, 3)

    # Vertices riding the flippers keep their normals; only skin is smoothed.
    joint_names = [g["nodes"][j].get("name") for j in g["skins"][0]["joints"]]
    on_fin_joint = np.array([name in fin_bones for name in joint_names])
    joints = glb.read(attrs["JOINTS_0"]).astype(np.int64)
    weights = glb.read(attrs["WEIGHTS_0"])
    fin = (weights * on_fin_joint[joints]).sum(1) > 0.5

    for t, name in enumerate(mesh["extras"]["targetNames"]):
        if not name.startswith("open."):
            continue
        target = prim["targets"][t]
        open_p = rest_p + glb.read(target["POSITION"])
        moved = (np.abs(open_p - rest_p).max(1) > 1e-7) & ~fin
        # Weld the copies the exporter split at UV seams (same spot, same
        # side), so normals come out smooth across them.
        keys = np.concatenate([np.round(open_p * 1e5).astype(np.int64), fin[:, None]], 1)
        _, weld = np.unique(keys, axis=0, return_inverse=True)
        weld = weld.ravel()
        # The moved skin plus the ring of skin round it (its normals change
        # with its neighbours').
        moved_w = np.zeros(weld.max() + 1, bool)
        moved_w[weld[moved]] = True
        touching = moved_w[weld[tris]].any(1)
        region_w = np.zeros_like(moved_w)
        region_w[weld[tris[touching]].ravel()] = True
        region = region_w[weld] & ~fin

        open_n = _vertex_normals(open_p, tris, weld)[weld]
        rows = np.nonzero(region)[0].astype(np.uint32)
        deltas = (open_n[rows] - rest_n[rows]).astype(np.float32)
        index_view = glb.append(rows)
        value_view = glb.append(deltas)
        g["accessors"].append(
            {
                "componentType": 5126,
                "count": len(rest_p),
                "type": "VEC3",
                "sparse": {
                    "count": len(rows),
                    "indices": {"bufferView": index_view, "componentType": 5125},
                    "values": {"bufferView": value_view},
                },
            }
        )
        target["NORMAL"] = len(g["accessors"]) - 1
        turn = np.degrees(np.arccos(np.clip((open_n[rows] * rest_n[rows]).sum(1), -1, 1)))
        print(f"{name}: smoothed {len(rows)} skin normals (moved {int(moved.sum())}), turn mean {turn.mean():.1f}° max {turn.max():.1f}°")
    glb.save(path)
