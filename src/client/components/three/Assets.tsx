import { Html, useCursor, useGLTF } from "@react-three/drei";
import { type ThreeEvent, useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useIntroDone } from "@/client/lib/intro";
import { penguinBus } from "@/client/lib/penguinBus";
import type { FloatBus } from "./Utils";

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

// Hop timeline (seconds)
const CROUCH = 0.14;
const AIR = 0.68;
const SETTLE = 0.5;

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
				lift = 4 * k * (1 - k) * 1.15;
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
		root.current.position.y = position[1] + lift;
		body.current.rotation.y = spin;
		body.current.scale.set(sxz, sy, sxz);
	});

	return (
		<group ref={root} position={position}>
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
			<Html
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

export function IceBerg({
	baseRotation = [0, 0, 0],
}: {
	baseRotation?: [number, number, number];
}) {
	const gltf = useGLTF("/iceberg/iceberg.gltf");
	return (
		<group rotation={baseRotation}>
			<primitive object={gltf.scene} scale={0.2} />
		</group>
	);
}

/**
 * Flat ring of water around the iceberg: slow idle ripples lapping outwards,
 * plus a bigger splash ring whenever the penguin lands.
 */
export function Ripples({
	bus,
	y = 0.5,
	inner = 3.5,
	outer = 9,
	reduceMotion,
}: {
	bus: FloatBus;
	y?: number;
	inner?: number;
	outer?: number;
	reduceMotion: boolean;
}) {
	const material = useMemo(
		() =>
			new THREE.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide,
				uniforms: {
					uTime: { value: 0 },
					uSplash: { value: 100 },
					uInner: { value: inner },
					uOuter: { value: outer },
				},
				vertexShader: /* glsl */ `
					varying vec2 vPos;
					void main() {
						vPos = position.xy;
						gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
					}
				`,
				fragmentShader: /* glsl */ `
					uniform float uTime;
					uniform float uSplash;
					uniform float uInner;
					uniform float uOuter;
					varying vec2 vPos;
					float ring(float r, float center, float width) {
						float d = (r - center) / width;
						return exp(-d * d);
					}
					void main() {
						float r = length(vPos);
						float span = uOuter - uInner;
						float a = 0.0;
						for (int i = 0; i < 3; i++) {
							float phase = fract(uTime * 0.12 + float(i) / 3.0);
							a += ring(r, uInner + phase * span, 0.1 + phase * 0.12) * pow(1.0 - phase, 1.6) * 0.13;
						}
						float s = clamp(uSplash / 1.6, 0.0, 1.0);
						a += ring(r, uInner + s * span * 0.75, 0.16 + s * 0.2) * pow(1.0 - s, 1.4) * 0.55;
						a += ring(r, uInner + s * span * 0.45, 0.1 + s * 0.15) * pow(1.0 - s, 2.0) * 0.35;
						float fade = smoothstep(uInner * 0.97, uInner * 1.05, r) * (1.0 - smoothstep(uOuter * 0.7, uOuter, r));
						gl_FragColor = vec4(0.86, 0.93, 1.0, a * fade);
					}
				`,
			}),
		[inner, outer],
	);

	useFrame((state) => {
		const t = state.clock.getElapsedTime();
		material.uniforms.uTime.value = reduceMotion ? 0 : t;
		material.uniforms.uSplash.value = t - bus.splashAt;
	});

	return (
		<mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, y, 0]} renderOrder={2}>
			<planeGeometry args={[outer * 2, outer * 2, 1, 1]} />
			<primitive object={material} attach="material" />
		</mesh>
	);
}

useGLTF.preload("/pengwu/pengwu.gltf");
useGLTF.preload("/iceberg/iceberg.gltf");
