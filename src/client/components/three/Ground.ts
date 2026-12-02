import * as THREE from "three";

/**
 * The flat-enough top of the iceberg around the penguin, as a height grid in
 * the space the penguin lives in. Lets it waddle about without walking off
 * the edge or sinking into the ice.
 */
export type Ground = {
	/** surface height under (x, z), or NaN off the ice */
	height: (x: number, z: number) => number;
	/** unit surface normal at (x, z), written into `out` */
	normal: (x: number, z: number, out: THREE.Vector3) => THREE.Vector3;
	/** whether the penguin can stand at (x, z) */
	walkable: (x: number, z: number) => boolean;
	/** whether every point on the straight line between two spots is walkable */
	clear: (x0: number, z0: number, x1: number, z1: number) => boolean;
};

const a = new THREE.Vector3();
const b = new THREE.Vector3();
const c = new THREE.Vector3();
const ab = new THREE.Vector3();
const ac = new THREE.Vector3();
const normal = new THREE.Vector3();
const m = new THREE.Matrix4();

/**
 * Rasterises the upward-facing triangles of `root` (in the space of `space`)
 * into a grid centred on `center`, then keeps the gently sloped cells that
 * are at least `margin` from any edge, no higher than `maxRise` above
 * `center` and connected to it.
 */
export function buildGround(
	root: THREE.Object3D,
	space: THREE.Object3D,
	{
		center,
		radius,
		cell = 0.05,
		margin = 0.22,
		maxSlope = 0.65,
		maxRise = Number.POSITIVE_INFINITY,
	}: {
		center: [number, number];
		radius: number;
		cell?: number;
		/** keep this far from edges and steep bits (the penguin's half-width) */
		margin?: number;
		/** steepest rise per unit run the penguin will walk on */
		maxSlope?: number;
		/** how far above the starting height it may climb */
		maxRise?: number;
	},
): Ground | null {
	const n = Math.ceil((radius * 2) / cell) + 1;
	const x0 = center[0] - radius;
	const z0 = center[1] - radius;
	const heights = new Float32Array(n * n).fill(Number.NEGATIVE_INFINITY);

	space.updateWorldMatrix(true, false);
	const toSpace = space.matrixWorld.clone().invert();

	root.traverse((object) => {
		if (!(object instanceof THREE.Mesh) || !object.visible) return;
		object.updateWorldMatrix(true, false);
		m.multiplyMatrices(toSpace, object.matrixWorld);
		const pos = object.geometry.getAttribute("position");
		const index = object.geometry.getIndex();
		const count = index ? index.count : pos.count;
		for (let i = 0; i < count; i += 3) {
			a.fromBufferAttribute(pos, index ? index.getX(i) : i).applyMatrix4(m);
			b.fromBufferAttribute(
				pos,
				index ? index.getX(i + 1) : i + 1,
			).applyMatrix4(m);
			c.fromBufferAttribute(
				pos,
				index ? index.getX(i + 2) : i + 2,
			).applyMatrix4(m);
			normal.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a));
			// Only surfaces you could stand on (either winding).
			if (Math.abs(normal.y) < 0.3 * normal.length()) continue;

			const iMin = Math.max(
				0,
				Math.ceil((Math.min(a.x, b.x, c.x) - x0) / cell),
			);
			const iMax = Math.min(
				n - 1,
				Math.floor((Math.max(a.x, b.x, c.x) - x0) / cell),
			);
			const jMin = Math.max(
				0,
				Math.ceil((Math.min(a.z, b.z, c.z) - z0) / cell),
			);
			const jMax = Math.min(
				n - 1,
				Math.floor((Math.max(a.z, b.z, c.z) - z0) / cell),
			);
			if (iMin > iMax || jMin > jMax) continue;

			// Barycentric coordinates in the xz plane.
			const det = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
			if (Math.abs(det) < 1e-9) continue;
			for (let j = jMin; j <= jMax; j++) {
				const pz = z0 + j * cell;
				for (let i = iMin; i <= iMax; i++) {
					const px = x0 + i * cell;
					const wa =
						((b.z - c.z) * (px - c.x) + (c.x - b.x) * (pz - c.z)) / det;
					const wb =
						((c.z - a.z) * (px - c.x) + (a.x - c.x) * (pz - c.z)) / det;
					const wc = 1 - wa - wb;
					if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue;
					const y = wa * a.y + wb * b.y + wc * c.y;
					const k = j * n + i;
					if (y > heights[k]) heights[k] = y;
				}
			}
		}
	});

	const at = (i: number, j: number) =>
		i < 0 || j < 0 || i >= n || j >= n
			? Number.NEGATIVE_INFINITY
			: heights[j * n + i];

	// Flat enough to stand on: every neighbour is ice and not too steep.
	const flat = new Uint8Array(n * n);
	for (let j = 0; j < n; j++) {
		for (let i = 0; i < n; i++) {
			const h = at(i, j);
			if (!Number.isFinite(h)) continue;
			let ok = true;
			for (const [di, dj] of NEIGHBOURS) {
				const hn = at(i + di, j + dj);
				if (!Number.isFinite(hn) || Math.abs(hn - h) > maxSlope * cell) {
					ok = false;
					break;
				}
			}
			flat[j * n + i] = ok ? 1 : 0;
		}
	}

	// Erode by the penguin's half-width so its body never hangs over an edge.
	const r = Math.ceil(margin / cell);
	const roomy = new Uint8Array(n * n);
	for (let j = 0; j < n; j++) {
		for (let i = 0; i < n; i++) {
			if (!flat[j * n + i]) continue;
			let ok = true;
			for (let dj = -r; dj <= r && ok; dj++) {
				for (let di = -r; di <= r; di++) {
					if (di * di + dj * dj > r * r) continue;
					const ii = i + di;
					const jj = j + dj;
					if (ii < 0 || jj < 0 || ii >= n || jj >= n || !flat[jj * n + ii]) {
						ok = false;
						break;
					}
				}
			}
			roomy[j * n + i] = ok ? 1 : 0;
		}
	}

	// Keep only the patch the penguin can reach from where it starts.
	const start = cellOf(center[0], center[1]);
	if (!start || !roomy[start[1] * n + start[0]]) return null;
	const reach = new Uint8Array(n * n);
	const queue = [start[1] * n + start[0]];
	const ceiling = heights[queue[0]] + maxRise;
	reach[queue[0]] = 1;
	while (queue.length) {
		const k = queue.pop() as number;
		const i = k % n;
		const j = (k - i) / n;
		for (const [di, dj] of NEIGHBOURS) {
			const ii = i + di;
			const jj = j + dj;
			if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
			const kk = jj * n + ii;
			if (reach[kk] || !roomy[kk] || heights[kk] > ceiling) continue;
			reach[kk] = 1;
			queue.push(kk);
		}
	}

	function cellOf(x: number, z: number): [number, number] | null {
		const i = Math.round((x - x0) / cell);
		const j = Math.round((z - z0) / cell);
		return i < 0 || j < 0 || i >= n || j >= n ? null : [i, j];
	}

	const walkable = (x: number, z: number) => {
		const ij = cellOf(x, z);
		return !!ij && reach[ij[1] * n + ij[0]] === 1;
	};

	const height = (x: number, z: number) => {
		const fx = (x - x0) / cell;
		const fz = (z - z0) / cell;
		const i = Math.floor(fx);
		const j = Math.floor(fz);
		const tx = fx - i;
		const tz = fz - j;
		const h00 = at(i, j);
		const h10 = at(i + 1, j);
		const h01 = at(i, j + 1);
		const h11 = at(i + 1, j + 1);
		if (![h00, h10, h01, h11].every(Number.isFinite)) {
			const ij = cellOf(x, z);
			const h = ij ? at(ij[0], ij[1]) : Number.NaN;
			return Number.isFinite(h) ? h : Number.NaN;
		}
		return (
			(h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz
		);
	};

	const clear = (ax: number, az: number, bx: number, bz: number) => {
		const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / (cell * 0.5));
		for (let s = 0; s <= steps; s++) {
			const t = steps ? s / steps : 0;
			if (!walkable(ax + (bx - ax) * t, az + (bz - az) * t)) return false;
		}
		return true;
	};

	const normalAt = (x: number, z: number, out: THREE.Vector3) => {
		const d = cell * 2;
		const dx = height(x + d, z) - height(x - d, z);
		const dz = height(x, z + d) - height(x, z - d);
		if (!Number.isFinite(dx) || !Number.isFinite(dz)) return out.set(0, 1, 0);
		return out.set(-dx, 2 * d, -dz).normalize();
	};

	return { height, normal: normalAt, walkable, clear };
}

const NEIGHBOURS = [
	[1, 0],
	[-1, 0],
	[0, 1],
	[0, -1],
] as const;
