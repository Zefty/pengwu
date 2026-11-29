import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { FloatBus } from "./Utils";

const BINS = 64;

/** Sea level in world space, shared with the ice so it can fade underwater. */
export type WaterLevel = {
	y: { value: number };
	/** world distance below the surface at which ice disappears */
	fade: { value: number };
	time: { value: number };
};

export function createWaterLevel(): WaterLevel {
	return { y: { value: -1e5 }, fade: { value: 1 }, time: { value: 0 } };
}
const MAX_CHUNKS = 3;
const worldPos = new THREE.Vector3();
const worldScale = new THREE.Vector3();

/** Where the ice crosses the water: the berg's outline plus small floes. */
export type Footprint = {
	center: [number, number];
	/** distance from `center` to the berg's waterline, per angle bin */
	radii: number[];
	/** x, z, radius of the small floating chunks */
	chunks: [number, number, number][];
};

/**
 * Slices every mesh under `root` with the plane y = waterY (in the space of
 * `space`) and returns the outline where the ice meets the water.
 */
export function computeFootprint(
	root: THREE.Object3D,
	space: THREE.Object3D,
	waterY: number,
): Footprint | null {
	space.updateWorldMatrix(true, false);
	const toSpace = space.matrixWorld.clone().invert();
	const shapes: THREE.Vector2[][] = [];
	const a = new THREE.Vector3();
	const b = new THREE.Vector3();
	const c = new THREE.Vector3();
	const m = new THREE.Matrix4();

	root.traverse((object) => {
		if (!(object instanceof THREE.Mesh) || !object.visible) return;
		object.updateWorldMatrix(true, false);
		m.multiplyMatrices(toSpace, object.matrixWorld);
		const pos = object.geometry.getAttribute("position");
		const index = object.geometry.getIndex();
		const count = index ? index.count : pos.count;
		const points: THREE.Vector2[] = [];
		const cross = (p: THREE.Vector3, q: THREE.Vector3) => {
			if ((p.y - waterY) * (q.y - waterY) >= 0) return;
			const t = (waterY - p.y) / (q.y - p.y);
			points.push(
				new THREE.Vector2(p.x + (q.x - p.x) * t, p.z + (q.z - p.z) * t),
			);
		};
		for (let i = 0; i < count; i += 3) {
			const i0 = index ? index.getX(i) : i;
			const i1 = index ? index.getX(i + 1) : i + 1;
			const i2 = index ? index.getX(i + 2) : i + 2;
			a.fromBufferAttribute(pos, i0).applyMatrix4(m);
			b.fromBufferAttribute(pos, i1).applyMatrix4(m);
			c.fromBufferAttribute(pos, i2).applyMatrix4(m);
			cross(a, b);
			cross(b, c);
			cross(c, a);
		}
		if (points.length) shapes.push(points);
	});
	if (!shapes.length) return null;

	const centroid = (points: THREE.Vector2[]) =>
		points
			.reduce((sum, p) => sum.add(p), new THREE.Vector2())
			.divideScalar(points.length);

	shapes.sort((x, y) => y.length - x.length);
	const [main, ...rest] = shapes;
	const center = centroid(main);

	const radii = new Array<number>(BINS).fill(-1);
	for (const p of main) {
		const dx = p.x - center.x;
		const dz = p.y - center.y;
		const bin =
			Math.floor((Math.atan2(dz, dx) / (Math.PI * 2) + 0.5) * BINS) % BINS;
		radii[bin] = Math.max(radii[bin], Math.hypot(dx, dz));
	}
	// Fill empty bins from their nearest neighbours, then smooth a little.
	for (let i = 0; i < BINS; i++) {
		if (radii[i] >= 0) continue;
		let l = 1;
		while (radii[(i - l + BINS) % BINS] < 0 && l < BINS) l++;
		let r = 1;
		while (radii[(i + r) % BINS] < 0 && r < BINS) r++;
		const left = radii[(i - l + BINS) % BINS];
		const right = radii[(i + r) % BINS];
		radii[i] = left + ((right - left) * l) / (l + r);
	}
	const smooth = radii.map(
		(v, i) =>
			(radii[(i - 1 + BINS) % BINS] + v * 2 + radii[(i + 1) % BINS]) / 4,
	);

	const chunks = rest.slice(0, MAX_CHUNKS).map((points) => {
		const c = centroid(points);
		// Mean distance: the floes are lumpy, and the max overshoots their edge.
		const r =
			points.reduce((sum, p) => sum + p.distanceTo(c), 0) / points.length;
		return [c.x, c.y, r] as [number, number, number];
	});

	return { center: [center.x, center.y], radii: smooth, chunks };
}

const vertexShader = /* glsl */ `
varying vec2 vP;
void main() {
	// Plane is laid flat, so local y points along -z in the scene.
	vP = vec2(position.x, -position.y);
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const fragmentShader = /* glsl */ `
uniform float uTime;
uniform float uSplash;
uniform float uOuter;
uniform vec2 uCenter;
uniform float uRadii[${BINS}];
uniform vec4 uChunks[${MAX_CHUNKS}];
uniform vec3 uDeep;
uniform vec3 uFoam;
varying vec2 vP;

float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float noise(vec2 p) {
	vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
	           mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}

// Distance (world units) from the nearest waterline: berg or floe.
float iceDistance(vec2 p) {
	vec2 d = p - uCenter;
	float f = (atan(d.y, d.x) / 6.2831853 + 0.5) * ${BINS}.0;
	float fi = floor(f);
	int i0 = int(fi) % ${BINS};
	int i1 = (i0 + 1) % ${BINS};
	float dist = length(d) - mix(uRadii[i0], uRadii[i1], f - fi);
	for (int i = 0; i < ${MAX_CHUNKS}; i++) {
		if (uChunks[i].w > 0.5) dist = min(dist, length(p - uChunks[i].xy) - uChunks[i].z);
	}
	return dist;
}

void main() {
	vec2 p = vP;
	float r = length(p);
	float dist = iceDistance(p);
	float n = noise(p * 2.6 + vec2(uTime * 0.22, -uTime * 0.16));
	vec2 dc = p - uCenter;
	float angle = atan(dc.y, dc.x);

	// A faint sheen on the water close to the berg.
	float alpha = 0.16 * (1.0 - smoothstep(0.0, 1.8, dist)) * (0.6 + 0.4 * n);
	vec3 col = uDeep * (0.9 + 0.3 * n);

	// Foam hugging the waterline, lapping in and out.
	float lap = 0.045 + 0.03 * sin(uTime * 1.6 + angle * 3.0 + n * 2.5);
	float edge = dist + (n - 0.5) * 0.1;
	float breakup = smoothstep(0.2, 0.65, noise(p * 4.5 + vec2(uTime * 0.12, uTime * 0.2)));
	float foam = smoothstep(lap + 0.09, lap - 0.02, edge) * (0.45 + 0.55 * breakup);

	// A gentle swell leaving the berg every few seconds.
	float phase = fract(uTime * 0.18);
	float swellR = 0.15 + phase * 0.9;
	float swell = exp(-pow((edge - swellR) / (0.1 + phase * 0.12), 2.0))
		* sin(phase * 3.14159) * breakup * 0.16;

	// Splash when the penguin lands: churned foam, then a ring that breaks up.
	float s = clamp(uSplash / 1.4, 0.0, 1.0);
	float churn = pow(1.0 - s, 3.0);
	float splashR = 0.05 + s * 1.3;
	float splash = exp(-pow((edge - splashR) / (0.07 + s * 0.14), 2.0))
		* pow(1.0 - s, 1.8) * (0.35 + 0.65 * breakup) * 0.65;

	float f = clamp(foam * (1.0 + 1.2 * churn) + swell + splash, 0.0, 1.0);
	col = mix(col, uFoam, f);
	alpha = max(alpha, f * 0.9);

	// Fade out well before the edge of the plane so it melts into the sea.
	alpha *= 1.0 - smoothstep(uOuter * 0.55, uOuter, r);
	gl_FragColor = vec4(col, alpha);
}
`;

export function Water({
	footprint,
	level,
	bus,
	reduceMotion,
	y,
	outer = 5,
}: {
	footprint: Footprint;
	level: WaterLevel;
	bus: FloatBus;
	reduceMotion: boolean;
	y: number;
	outer?: number;
}) {
	const material = useMemo(
		() =>
			new THREE.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				uniforms: {
					uTime: { value: 0 },
					uSplash: { value: 100 },
					uOuter: { value: outer },
					uCenter: { value: new THREE.Vector2() },
					uRadii: { value: new Array(BINS).fill(0) },
					uChunks: {
						value: Array.from(
							{ length: MAX_CHUNKS },
							() => new THREE.Vector4(),
						),
					},
					uDeep: { value: new THREE.Color(0.05, 0.085, 0.19) },
					uFoam: { value: new THREE.Color(0.86, 0.92, 1) },
				},
				vertexShader,
				fragmentShader,
			}),
		[outer],
	);

	useEffect(() => {
		const u = material.uniforms;
		u.uCenter.value.set(...footprint.center);
		u.uRadii.value = footprint.radii;
		u.uChunks.value.forEach((v: THREE.Vector4, i: number) => {
			const chunk = footprint.chunks[i];
			if (chunk) v.set(chunk[0], chunk[1], chunk[2], 1);
			else v.set(0, 0, 0, 0);
		});
	}, [material, footprint]);

	useEffect(() => () => material.dispose(), [material]);

	const ref = useRef<THREE.Mesh>(null);
	useFrame((state) => {
		const t = state.clock.getElapsedTime();
		if (ref.current) {
			level.y.value = ref.current.getWorldPosition(worldPos).y;
			level.fade.value = 0.75 * ref.current.getWorldScale(worldScale).y;
			level.time.value = reduceMotion ? 0 : t;
		}
		material.uniforms.uTime.value = reduceMotion ? 0 : t;
		material.uniforms.uSplash.value = t - bus.splashAt;
	});

	return (
		<mesh
			ref={ref}
			rotation={[-Math.PI / 2, 0, 0]}
			position={[0, y, 0]}
			renderOrder={2}
		>
			<planeGeometry args={[outer * 2, outer * 2, 1, 1]} />
			<primitive object={material} attach="material" />
		</mesh>
	);
}
