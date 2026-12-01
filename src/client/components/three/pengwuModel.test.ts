import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";

/**
 * Checks on the penguin model built by blender/pudgy/rig_pudgy.py.
 *
 * Its colour texture must be padded: texels that no UV triangle covers take
 * the colour of the painted island beside them (blender/pudgy/texture.py).
 * Left white, they bleed into every UV seam on the GPU's smaller mip levels,
 * drawing faint white lines down the back of a small penguin.
 */

const MODEL = new URL("../../../../public/pengwu/pengwu.glb", import.meta.url);

describe("pengwu.glb", () => {
	const { uv, indices, png } = readGlb(readFileSync(MODEL));
	const texture = decodePng(png);

	it("has no white texture margin round the body blue", () => {
		const { width, height } = texture;
		const covered = coverage(uv, indices, width, height);
		const colour = (i: number) => texture.data.subarray(i * texture.channels);
		const isBlue = (i: number) => colour(i)[2] - colour(i)[0] > 60;
		const isWhite = (i: number) =>
			colour(i)[0] > 240 && colour(i)[1] > 240 && colour(i)[2] > 240;
		// A small penguin samples mip levels a few texels across, so look
		// that far out: an uncovered white texel whose nearest covered
		// texels are all blue is margin that should have been padded blue.
		const reach = 6;
		const offsets: [number, number, number][] = [];
		for (let dy = -reach; dy <= reach; dy++) {
			for (let dx = -reach; dx <= reach; dx++) {
				const d = dx * dx + dy * dy;
				if (d > 0 && d <= reach * reach) offsets.push([d, dx, dy]);
			}
		}
		offsets.sort((p, q) => p[0] - q[0]);
		let bleeding = 0;
		for (let y = reach; y < height - reach; y++) {
			for (let x = reach; x < width - reach; x++) {
				const i = y * width + x;
				if (covered[i] || !isWhite(i)) continue;
				let nearest = 0;
				let allBlue = true;
				for (const [d, dx, dy] of offsets) {
					if (nearest && d > nearest) break;
					const j = i + dy * width + dx;
					if (!covered[j]) continue;
					nearest = d;
					allBlue &&= isBlue(j);
				}
				if (nearest && allBlue) bleeding++;
			}
		}
		expect(bleeding).toBe(0);
	});
});

/** The first primitive's UVs and triangles, and the first image's PNG. */
function readGlb(glb: Buffer) {
	const jsonLength = glb.readUInt32LE(12);
	const json = JSON.parse(glb.toString("utf8", 20, 20 + jsonLength));
	const bin = glb.subarray(20 + jsonLength + 8);
	const view = (index: number) => {
		const v = json.bufferViews[index];
		return bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
	};
	const accessor = (index: number) => {
		const a = json.accessors[index];
		const bytes = view(a.bufferView).subarray(a.byteOffset ?? 0);
		const size =
			{ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type as string] ?? 1;
		const n = a.count * size;
		const copy = (Type: { BYTES_PER_ELEMENT: number }) =>
			bytes.buffer.slice(
				bytes.byteOffset,
				bytes.byteOffset + n * Type.BYTES_PER_ELEMENT,
			);
		if (a.componentType === 5126) return new Float32Array(copy(Float32Array));
		if (a.componentType === 5125) return new Uint32Array(copy(Uint32Array));
		return new Uint16Array(copy(Uint16Array));
	};
	const primitive = json.meshes[0].primitives[0];
	return {
		uv: accessor(primitive.attributes.TEXCOORD_0),
		indices: accessor(primitive.indices),
		png: view(json.images[0].bufferView),
	};
}

/** Which texels have their centre inside a UV triangle (glTF UVs: v down). */
function coverage(
	uv: ArrayLike<number>,
	indices: ArrayLike<number>,
	width: number,
	height: number,
) {
	const covered = new Uint8Array(width * height);
	for (let t = 0; t < indices.length; t += 3) {
		const [ax, ay, bx, by, cx, cy] = [0, 1, 2].flatMap((k) => [
			uv[indices[t + k] * 2] * width,
			uv[indices[t + k] * 2 + 1] * height,
		]);
		const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
		if (Math.abs(area) < 1e-12) continue;
		const s = Math.sign(area);
		const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
		const x1 = Math.min(width - 1, Math.ceil(Math.max(ax, bx, cx)));
		const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy)));
		const y1 = Math.min(height - 1, Math.ceil(Math.max(ay, by, cy)));
		for (let y = y0; y <= y1; y++) {
			for (let x = x0; x <= x1; x++) {
				const px = x + 0.5;
				const py = y + 0.5;
				if (
					((bx - px) * (cy - py) - (by - py) * (cx - px)) * s >= 0 &&
					((cx - px) * (ay - py) - (cy - py) * (ax - px)) * s >= 0 &&
					((ax - px) * (by - py) - (ay - py) * (bx - px)) * s >= 0
				) {
					covered[y * width + x] = 1;
				}
			}
		}
	}
	return covered;
}

/** Decode an 8-bit, non-interlaced RGB or RGBA PNG (what Blender writes). */
function decodePng(png: Buffer) {
	let width = 0;
	let height = 0;
	let channels = 0;
	const idat: Buffer[] = [];
	for (let pos = 8; pos < png.length; ) {
		const length = png.readUInt32BE(pos);
		const type = png.toString("ascii", pos + 4, pos + 8);
		const data = png.subarray(pos + 8, pos + 8 + length);
		if (type === "IHDR") {
			width = data.readUInt32BE(0);
			height = data.readUInt32BE(4);
			if (data[8] !== 8 || data[12] !== 0) throw new Error("unsupported PNG");
			channels = { 2: 3, 6: 4 }[data[9]] ?? 0;
			if (!channels) throw new Error("unsupported PNG colour type");
		}
		if (type === "IDAT") idat.push(data);
		pos += 12 + length;
	}
	const raw = inflateSync(Buffer.concat(idat));
	const stride = width * channels;
	const data = new Uint8Array(height * stride);
	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)];
		const line = y * (stride + 1) + 1;
		for (let x = 0; x < stride; x++) {
			const i = y * stride + x;
			const a = x >= channels ? data[i - channels] : 0;
			const b = y > 0 ? data[i - stride] : 0;
			const c = x >= channels && y > 0 ? data[i - stride - channels] : 0;
			const p = a + b - c;
			const paeth =
				Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c)
					? a
					: Math.abs(p - b) <= Math.abs(p - c)
						? b
						: c;
			const predictor = [0, a, b, (a + b) >> 1, paeth][filter] ?? 0;
			data[i] = (raw[line + x] + predictor) & 255;
		}
	}
	return { width, height, channels, data };
}
