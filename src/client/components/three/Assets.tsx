import { Html, useCursor, useGLTF } from "@react-three/drei";
import { type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import * as THREE from "three";
import { useIntroDone } from "@/client/lib/intro";
import { penguinBus } from "@/client/lib/penguinBus";
import type { FloatBus } from "./Utils";
import { computeFootprint, type Footprint, type WaterLevel } from "./Water";

const MESSAGES = [
	"Noot noot!",
	"Hire me, maybe?",
	"TypeScript and .NET are my two flippers.",
	"Fish-driven development.",
	"Ship it, then nap.",
	"Again! Again!",
	"I've been told I'm a 10x waddler.",
];

const MODEL_SCALE = 0.7;
const FOOT_OFFSET = 0.95 * MODEL_SCALE;

// Hop timeline (seconds) and peak height (model units). Kept low so the
// penguin stays clear of the nav with the berg centred near the top.
const CROUCH = 0.14;
const AIR = 0.6;
const SETTLE = 0.5;
const HOP_HEIGHT = 0.65;

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
const easeInOutCubic = (t: number) =>
	t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;

export function PudgyPenguin({
	position = [0, 0, 0],
	bus,
	reduceMotion,
}: {
	position?: [number, number, number];
	bus: FloatBus;
	reduceMotion: boolean;
}) {
	const gltf = useGLTF("/pengwu/pengwu.gltf");
	const root = useRef<THREE.Group>(null);
	const look = useRef<THREE.Group>(null);
	const body = useRef<THREE.Group>(null);
	const hop = useRef({ start: -1, landed: false, pending: false });
	const messageIndex = useRef(0);
	const bubbleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const hasInteracted = useRef(false);

	const [hovered, setHovered] = useState(false);
	// Text stays mounted while the bubble fades out; `open` drives visibility.
	const [bubble, setBubble] = useState({ id: 0, text: "", open: false });
	const introDone = useIntroDone();
	useCursor(hovered);
	// Html would otherwise mount into the event source (the scroll viewport)
	// and stay pinned on screen; keep it next to the canvas so it scrolls away.
	const gl = useThree((s) => s.gl);
	const [bubblePortal] = useState(() => ({
		current: gl.domElement.parentElement as HTMLElement,
	}));

	const say = (text: string, ms = 2400) => {
		clearTimeout(bubbleTimer.current);
		setBubble((prev) => ({ id: prev.id + 1, text, open: true }));
		bubbleTimer.current = setTimeout(
			() => setBubble((prev) => ({ ...prev, open: false })),
			ms,
		);
	};

	const startHop = (text?: string) => {
		hasInteracted.current = true;
		if (hop.current.start >= 0 && !hop.current.landed) return; // mid-air
		hop.current.pending = true;
		hop.current.landed = false;
		const next = text ?? MESSAGES[messageIndex.current % MESSAGES.length];
		if (!text) messageIndex.current += 1;
		say(next);
	};

	// One-time nudge so visitors know the penguin is interactive.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `say` only touches refs and state setters
	useEffect(() => {
		if (!introDone) return;
		const t = setTimeout(() => {
			if (!hasInteracted.current) say("Psst, click me!", 3200);
		}, 2600);
		return () => clearTimeout(t);
	}, [introDone]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: `startHop` only touches refs and state setters
	useEffect(() => penguinBus.subscribe((cmd) => startHop(cmd.say)), []);
	useEffect(() => () => clearTimeout(bubbleTimer.current), []);

	const onClick = (e: ThreeEvent<MouseEvent>) => {
		e.stopPropagation();
		startHop();
	};

	useFrame((state, delta) => {
		if (!root.current || !look.current || !body.current) return;
		const t = state.clock.getElapsedTime();
		const smoothing = 1 - Math.exp(-8 * delta);

		if (hop.current.pending) {
			hop.current.pending = false;
			hop.current.start = t;
		}

		// Follow the cursor with the whole body.
		const lean = hovered ? 0.12 : 0;
		const targetX =
			(20 * Math.PI) / 180 - state.pointer.y * Math.PI * 0.05 + lean;
		const targetY = (-45 * Math.PI) / 180 + state.pointer.x * Math.PI * 0.08;
		const targetZ = (10 * Math.PI) / 180 - state.pointer.x * Math.PI * 0.01;
		look.current.rotation.x = THREE.MathUtils.lerp(
			look.current.rotation.x,
			targetX,
			smoothing,
		);
		look.current.rotation.y = THREE.MathUtils.lerp(
			look.current.rotation.y,
			targetY,
			smoothing,
		);
		look.current.rotation.z = THREE.MathUtils.lerp(
			look.current.rotation.z,
			targetZ,
			smoothing,
		);

		// Idle breathing (squash around the feet).
		const breathe = reduceMotion ? 0 : Math.sin(t * 2.4);
		let sy = 1 + breathe * 0.018;
		let sxz = 1 - breathe * 0.009;
		let lift = 0;
		let spin = 0;

		const h = hop.current.start >= 0 ? t - hop.current.start : -1;
		if (h >= 0 && reduceMotion) {
			// Reduced motion: no jump, just a quick happy squish.
			const k = Math.min(h / 0.4, 1);
			const s = Math.sin(k * Math.PI) * 0.08;
			sy -= s;
			sxz += s * 0.5;
			if (k >= 1) hop.current.start = -1;
		} else if (h >= 0) {
			if (h < CROUCH) {
				const k = easeOutCubic(h / CROUCH);
				sy -= 0.18 * k;
				sxz += 0.09 * k;
			} else if (h < CROUCH + AIR) {
				const k = (h - CROUCH) / AIR;
				lift = 4 * k * (1 - k) * HOP_HEIGHT;
				spin = easeInOutCubic(k) * Math.PI * 2;
				const stretch = Math.max(0, 1 - k * 2.2) * 0.14;
				sy += stretch;
				sxz -= stretch * 0.5;
			} else if (h < CROUCH + AIR + SETTLE) {
				if (!hop.current.landed) {
					hop.current.landed = true;
					bus.kick(1, t);
				}
				const k = (h - CROUCH - AIR) / SETTLE;
				const s = Math.exp(-5 * k) * Math.cos(k * 16) * 0.16;
				sy -= s;
				sxz += s * 0.5;
			} else {
				hop.current.start = -1;
			}
		}

		const hoverScale = THREE.MathUtils.lerp(
			root.current.scale.x,
			hovered ? 1.05 : 1,
			smoothing,
		);
		root.current.scale.setScalar(hoverScale);
		root.current.position.y = lift;
		body.current.rotation.y = spin;
		body.current.scale.set(sxz, sy, sxz);
	});

	return (
		<group position={position}>
			<group ref={root}>
				<group ref={look}>
					{/* pivot at the feet so squash and stretch look grounded */}
					<group ref={body} position={[0, -FOOT_OFFSET, 0]}>
						{/* biome-ignore lint/a11y/noStaticElementInteractions: three.js object, not DOM; keyboard users get the same hop from the "Waddle this way" button */}
						<primitive
							object={gltf.scene}
							scale={MODEL_SCALE}
							position={[0, FOOT_OFFSET, 0]}
							onClick={onClick}
							onPointerOver={(e: ThreeEvent<PointerEvent>) => {
								e.stopPropagation();
								setHovered(true);
							}}
							onPointerOut={() => setHovered(false)}
						/>
					</group>
				</group>
			</group>
			{/* Outside the hopping group so the bubble stays put and readable. */}
			<Html
				portal={bubblePortal}
				position={[0.3, 0.8, 0]}
				style={{ pointerEvents: "none" }}
				zIndexRange={[5, 0]}
			>
				<SpeechBubble bubble={bubble} />
			</Html>
		</group>
	);
}

function SpeechBubble({
	bubble,
}: {
	bubble: { id: number; text: string; open: boolean };
}) {
	return (
		<div
			data-open={bubble.open ? "" : undefined}
			className="glass pointer-events-none absolute bottom-0 left-0 origin-bottom-left translate-y-1 scale-90 rounded-2xl rounded-bl-sm px-3.5 py-2 text-sm font-semibold whitespace-nowrap text-ice opacity-0 transition-[opacity,translate,scale] duration-150 ease-out-strong data-open:translate-y-0 data-open:scale-100 data-open:opacity-100 data-open:duration-200 motion-reduce:transition-opacity"
		>
			<span
				key={bubble.id}
				className="block transition-[opacity,filter] duration-200 ease-out-strong starting:opacity-0 starting:blur-[2px]"
			>
				{bubble.text}
			</span>
		</div>
	);
}

/** Material name of the translucent "sea" disc baked into the model. */
const MODEL_WATER_MATERIAL = "blinn3SG.004";

/**
 * Ice that sinks into the sea: below the waterline it turns aqua and then
 * fades into the deep, so the berg reads as floating rather than hovering.
 */
function createIceMaterial(level: WaterLevel) {
	const material = new THREE.MeshStandardMaterial({
		color: new THREE.Color(0.82, 0.88, 0.98),
		roughness: 0.55,
		emissive: new THREE.Color(0.02, 0.035, 0.08),
	});
	material.userData.ice = true;
	material.onBeforeCompile = (shader) => {
		shader.uniforms.uWaterY = level.y;
		shader.uniforms.uWaterFade = level.fade;
		shader.uniforms.uWaterTime = level.time;
		shader.vertexShader = shader.vertexShader
			.replace(
				"#include <common>",
				"#include <common>\nvarying vec3 vWaterWorld;",
			)
			.replace(
				"#include <project_vertex>",
				"#include <project_vertex>\nvWaterWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;",
			);
		shader.fragmentShader = shader.fragmentShader
			.replace(
				"#include <common>",
				"#include <common>\nuniform float uWaterY;\nuniform float uWaterFade;\nuniform float uWaterTime;\nvarying vec3 vWaterWorld;",
			)
			.replace(
				"#include <dithering_fragment>",
				`#include <dithering_fragment>
				float underwater = uWaterY - vWaterWorld.y;
				if (underwater > -0.02 * uWaterFade) {
					// Light rippling across the ice just below the surface.
					float ripple = sin(vWaterWorld.x * 7.0 / uWaterFade + uWaterTime * 1.3)
						* sin(vWaterWorld.z * 6.0 / uWaterFade - uWaterTime * 0.9);
					vec3 shallow = gl_FragColor.rgb * vec3(0.3, 0.56, 0.76)
						+ vec3(0.07, 0.15, 0.2) * ripple * ripple;
					float k = smoothstep(-0.02 * uWaterFade, uWaterFade, underwater);
					gl_FragColor.rgb = mix(gl_FragColor.rgb, shallow, smoothstep(-0.02, 0.06, underwater / uWaterFade));
					gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.07, 0.09, 0.21), k * k * (3.0 - 2.0 * k));
				}`,
			);
	};
	return material;
}

export function IceBerg({
	baseRotation = [0, 0, 0],
	waterY,
	level,
	onFootprint,
}: {
	baseRotation?: [number, number, number];
	/** height of the sea in the parent's space */
	waterY: number;
	level: WaterLevel;
	onFootprint: (footprint: Footprint | null) => void;
}) {
	const gltf = useGLTF("/iceberg/iceberg.gltf");
	const ref = useRef<THREE.Group>(null);

	// biome-ignore lint/correctness/useExhaustiveDependencies: computed once per model; the callback is a state setter
	useLayoutEffect(() => {
		const group = ref.current;
		const space = group?.parent;
		if (!group || !space) return;

		// The model ships with a disc of water around the berg; the scene
		// draws its own sea, so hide that disc and swap in the sinking ice.
		const ice: THREE.Mesh[] = [];
		gltf.scene.traverse((object) => {
			if (!(object instanceof THREE.Mesh)) return;
			if (object.userData.water) return;
			if (object.material.name === MODEL_WATER_MATERIAL) {
				object.visible = false;
				object.userData.water = true;
				return;
			}
			const previous = object.material as THREE.Material;
			object.material = createIceMaterial(level);
			if (previous.userData.ice) previous.dispose();
			ice.push(object);
		});

		// Small floes in the model sit above sea level; settle them so most
		// of each one is underwater, like real ice.
		space.updateWorldMatrix(true, false);
		const toSpace = space.matrixWorld.clone().invert();
		const main = ice.reduce((a, b) =>
			b.geometry.getAttribute("position").count >
			a.geometry.getAttribute("position").count
				? b
				: a,
		);
		for (const mesh of ice) {
			if (mesh === main || mesh.userData.settled || !mesh.parent) continue;
			mesh.updateWorldMatrix(true, false);
			const box = new THREE.Box3().setFromBufferAttribute(
				mesh.geometry.getAttribute("position") as THREE.BufferAttribute,
			);
			box.applyMatrix4(
				new THREE.Matrix4().multiplyMatrices(toSpace, mesh.matrixWorld),
			);
			const height = box.max.y - box.min.y;
			const dy = waterY + height * 0.3 - box.max.y;
			// Convert the vertical shift into the mesh's parent space.
			const parentToSpace = new THREE.Matrix4().multiplyMatrices(
				toSpace,
				mesh.parent.matrixWorld,
			);
			const inverse = parentToSpace.clone().invert();
			const from = new THREE.Vector3().applyMatrix4(inverse);
			const to = new THREE.Vector3(0, dy, 0).applyMatrix4(inverse);
			mesh.position.add(to.sub(from));
			mesh.userData.settled = true;
		}

		onFootprint(computeFootprint(group, space, waterY));
	}, [gltf, waterY]);

	return (
		<group ref={ref} rotation={baseRotation}>
			<primitive object={gltf.scene} scale={0.2} />
		</group>
	);
}

useGLTF.preload("/pengwu/pengwu.gltf");
useGLTF.preload("/iceberg/iceberg.gltf");
