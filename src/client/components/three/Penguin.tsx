import { Html, useCursor, useGLTF } from "@react-three/drei";
import { type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import * as THREE from "three";
import { useIntroDone } from "@/client/lib/intro";
import { penguinBus } from "@/client/lib/penguinBus";
import { buildGround, type Ground } from "./Ground";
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

// Hop timeline (seconds) and peak height (model units). Kept low so the
// penguin stays clear of the nav with the berg centred near the top.
const CROUCH = 0.14;
const AIR = 0.55;
const SETTLE = 0.5;
const HOP_HEIGHT = 0.5;

// Standing pose: three-quarters on, leaning towards the camera above.
const REST_YAW = (-45 * Math.PI) / 180;
const REST_PITCH = (20 * Math.PI) / 180;
const REST_ROLL = (10 * Math.PI) / 180;

// Wandering: scene units per second, how far from its spot it roams, full
// gait cycles (two steps) per second, and how fast it turns (rad/s).
const WALK_SPEED = 0.32;
const ROAM_RADIUS = 1.1;
const GAIT_HZ = 1.7;
const TURN_SPEED = 3.2;

type Gesture = { kind: "flap" | "look" | "peer"; start: number; dir: number };
const GESTURE_LENGTH: Record<Gesture["kind"], number> = {
	flap: 1.1,
	look: 2.4,
	peer: 1.8,
};

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
const easeInOutCubic = (t: number) =>
	t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
/** 0 → 1 → 0 over k in [0, 1], with gentle ramps at each end */
const envelope = (k: number, ramp = 0.25) =>
	Math.min(
		THREE.MathUtils.smoothstep(k, 0, ramp),
		1 - THREE.MathUtils.smoothstep(k, 1 - ramp, 1),
	);
/** shortest signed angle from `from` to `to` */
const angleTo = (from: number, to: number) =>
	Math.atan2(Math.sin(to - from), Math.cos(to - from));
const random = (min: number, max: number) => min + Math.random() * (max - min);

export function PudgyPenguin({
	position = [0, 0, 0],
	bus,
	reduceMotion,
	ground,
}: {
	position?: [number, number, number];
	bus: FloatBus;
	reduceMotion: boolean;
	/** the iceberg, so the penguin can find somewhere to walk */
	ground: THREE.Object3D | null;
}) {
	const gltf = useGLTF("/pengwu/pengwu.gltf");
	const home = useRef<THREE.Group>(null);
	const walker = useRef<THREE.Group>(null);
	const root = useRef<THREE.Group>(null);
	const look = useRef<THREE.Group>(null);
	const body = useRef<THREE.Group>(null);
	const hop = useRef({ start: -1, landed: false, pending: false });
	const messageIndex = useRef(0);
	const bubbleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const hasInteracted = useRef(false);
	const surface = useRef<Ground | null>(null);
	const brain = useRef({
		mode: "idle" as "idle" | "walk",
		/** when the current idle spell ends */
		until: 4,
		/** offset from home, and where it's heading */
		x: 0,
		z: 0,
		tx: 0,
		tz: 0,
		y: 0,
		yaw: REST_YAW,
		/** gait phase, and 0..1 blend from standing to walking */
		phase: 0,
		gait: 0,
		gesture: null as Gesture | null,
		flapL: 0,
		flapR: 0,
	});
	const [rig] = useState(() => ({
		uFlap: { value: new THREE.Vector2() },
		uFoot: { value: new THREE.Vector2() },
	}));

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

	// Hinge the flippers and lift the feet in the vertex shader: the model
	// is a single unrigged mesh, so there are no bones to animate.
	useLayoutEffect(() => {
		gltf.scene.traverse((object) => {
			if (!(object instanceof THREE.Mesh)) return;
			const material = object.material as THREE.Material;
			material.onBeforeCompile = (shader) => {
				shader.uniforms.uFlap = rig.uFlap;
				shader.uniforms.uFoot = rig.uFoot;
				shader.vertexShader = shader.vertexShader
					.replace("#include <common>", `#include <common>\n${LIMBS_GLSL}`)
					.replace(
						"#include <beginnormal_vertex>",
						`#include <beginnormal_vertex>
						float flipperAngle = pengwuFlipperAngle(position);
						objectNormal = pengwuHinge(objectNormal, vec2(0.0), flipperAngle);`,
					)
					.replace(
						"#include <begin_vertex>",
						`#include <begin_vertex>
						transformed = pengwuHinge(transformed, vec2(sign(position.x) * 0.47, 0.04), flipperAngle);
						transformed.y += (position.x > 0.0 ? uFoot.y : uFoot.x) * pengwuFootWeight(position);`,
					);
			};
			material.customProgramCacheKey = () => "pengwu-limbs";
			material.needsUpdate = true;
		});
	}, [gltf, rig]);

	// Map out the walkable ice once the berg has settled.
	useEffect(() => {
		const space = home.current?.parent;
		if (!ground || !space) return;
		surface.current = buildGround(ground, space, {
			center: [position[0], position[2]],
			radius: ROAM_RADIUS + 0.3,
			// Climbing the back of the berg would lift it into the nav.
			maxRise: 0.15,
		});
	}, [ground, position[0], position[2]]);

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
		brain.current.gesture = null;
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

	/** Somewhere new to waddle to, reachable in a straight line. */
	const pickTarget = (g: Ground) => {
		const ai = brain.current;
		const [hx, , hz] = position;
		// Drift back towards centre stage when it has wandered off.
		const far = Math.hypot(ai.x, ai.z) > ROAM_RADIUS * 0.55;
		for (let attempt = 0; attempt < 20; attempt++) {
			const homeward = far && attempt < 4;
			const angle = random(0, Math.PI * 2);
			const r = homeward ? random(0, 0.25) : random(0.2, ROAM_RADIUS);
			const x = Math.cos(angle) * r;
			const z = Math.sin(angle) * r;
			if (Math.hypot(x - ai.x, z - ai.z) < 0.3) continue;
			if (!g.clear(hx + ai.x, hz + ai.z, hx + x, hz + z)) continue;
			ai.tx = x;
			ai.tz = z;
			return true;
		}
		return false;
	};

	useFrame((state, delta) => {
		if (!walker.current || !root.current || !look.current || !body.current)
			return;
		const dt = Math.min(delta, 1 / 20);
		const t = state.clock.getElapsedTime();
		const smoothing = 1 - Math.exp(-8 * dt);
		const ai = brain.current;
		const g = surface.current;

		if (hop.current.pending) {
			hop.current.pending = false;
			hop.current.start = t;
		}
		const h = hop.current.start >= 0 ? t - hop.current.start : -1;
		const hopping = h >= 0;

		// --- Decide what to do next -------------------------------------
		const alive = !reduceMotion && introDone;
		if (hovered) {
			// Stop and pay attention to the visitor.
			ai.mode = "idle";
			ai.until = Math.max(ai.until, t + 1.2);
		} else if (alive && ai.mode === "idle" && !hopping && t > ai.until) {
			const roll = Math.random();
			if (roll < 0.55 && g && pickTarget(g)) {
				ai.mode = "walk";
			} else if (roll < 0.85) {
				const kinds: Gesture["kind"][] = ["flap", "look", "look", "peer"];
				const kind = kinds[Math.floor(Math.random() * kinds.length)];
				ai.gesture = { kind, start: t, dir: Math.random() < 0.5 ? -1 : 1 };
				ai.until = t + GESTURE_LENGTH[kind] + random(1, 2.5);
			} else {
				ai.until = t + random(1.5, 3.5);
			}
		}
		if (ai.gesture && t - ai.gesture.start > GESTURE_LENGTH[ai.gesture.kind]) {
			ai.gesture = null;
		}

		// --- Move -------------------------------------------------------
		let walking = false;
		if (ai.mode === "walk" && !hopping) {
			const dx = ai.tx - ai.x;
			const dz = ai.tz - ai.z;
			const dist = Math.hypot(dx, dz);
			if (dist < 0.01) {
				ai.mode = "idle";
				ai.until = t + random(2, 5);
			} else {
				const heading = Math.atan2(dx, dz);
				const turn = angleTo(ai.yaw, heading);
				ai.yaw += Math.sign(turn) * Math.min(Math.abs(turn), TURN_SPEED * dt);
				// Shuffle round on the spot first, then set off.
				const facing = Math.cos(turn);
				walking = true;
				if (facing > 0.7) {
					// Ease in and out of each leg so it doesn't skate.
					const speed = WALK_SPEED * Math.min(1, dist / 0.15 + 0.3);
					const step = Math.min(dist, speed * dt * facing * ai.gait);
					ai.x += (dx / dist) * step;
					ai.z += (dz / dist) * step;
				}
			}
		} else if (!hopping) {
			// Standing: face the camera, follow the cursor, glance around.
			let target = REST_YAW + state.pointer.x * Math.PI * 0.08;
			if (ai.gesture?.kind === "look") {
				const k = (t - ai.gesture.start) / GESTURE_LENGTH.look;
				target += ai.gesture.dir * 1.1 * envelope(k, 0.2);
			}
			ai.yaw += angleTo(ai.yaw, target) * (1 - Math.exp(-5 * dt));
		}

		ai.gait = THREE.MathUtils.lerp(
			ai.gait,
			walking ? 1 : 0,
			1 - Math.exp(-6 * dt),
		);
		// Keep stepping while turning on the spot, and finish the stride
		// when stopping rather than freezing mid-step.
		if (ai.gait > 0.01) ai.phase += Math.PI * 2 * GAIT_HZ * dt;
		const step = Math.sin(ai.phase);

		if (g) {
			// Follow the ice up and down, relative to where it was placed.
			const [hx, , hz] = position;
			const ground = g.height(hx + ai.x, hz + ai.z);
			const base = g.height(hx, hz);
			if (Number.isFinite(ground) && Number.isFinite(base)) {
				ai.y = THREE.MathUtils.lerp(
					ai.y,
					ground - base,
					1 - Math.exp(-12 * dt),
				);
			}
		}

		// --- Pose -------------------------------------------------------
		const stand = 1 - ai.gait;
		const lean = hovered ? 0.12 : 0;
		let pitch =
			(REST_PITCH - state.pointer.y * Math.PI * 0.05 + lean) * stand +
			0.1 * ai.gait;
		const roll3q = (REST_ROLL - state.pointer.x * Math.PI * 0.01) * stand;
		if (ai.gesture?.kind === "peer") {
			// Peek over at the water.
			const k = (t - ai.gesture.start) / GESTURE_LENGTH.peer;
			pitch += 0.35 * envelope(k, 0.3);
		}
		look.current.rotation.set(
			THREE.MathUtils.lerp(look.current.rotation.x, pitch, smoothing),
			ai.yaw,
			THREE.MathUtils.lerp(look.current.rotation.z, roll3q, smoothing),
		);

		// Idle breathing (squash around the feet).
		const breathe = reduceMotion ? 0 : Math.sin(t * 2.4);
		let sy = 1 + breathe * 0.018;
		let sxz = 1 - breathe * 0.009;
		let lift = 0;
		let spin = 0;

		// Flippers: a lazy sway at rest, out for balance when walking.
		let flap =
			(reduceMotion ? 0 : Math.sin(t * 1.6) * 0.05) +
			0.32 * ai.gait +
			(hovered ? 0.22 : 0);
		let flapSwing = 0.14 * step * ai.gait;

		if (ai.gesture?.kind === "flap") {
			const k = (t - ai.gesture.start) / GESTURE_LENGTH.flap;
			const beat = Math.abs(Math.sin(k * Math.PI * 3)) * (1 - k * 0.4);
			flap += 0.9 * beat;
			sy += 0.03 * beat;
			flapSwing = 0;
		}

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
				flap -= 0.08 * k;
			} else if (h < CROUCH + AIR) {
				const k = (h - CROUCH) / AIR;
				lift = 4 * k * (1 - k) * HOP_HEIGHT;
				spin = easeInOutCubic(k) * Math.PI * 2;
				const stretch = Math.max(0, 1 - k * 2.2) * 0.14;
				sy += stretch;
				sxz -= stretch * 0.5;
				flap += Math.sin(k * Math.PI) * 1.15;
			} else if (h < CROUCH + AIR + SETTLE) {
				if (!hop.current.landed) {
					hop.current.landed = true;
					bus.kick(1, t);
				}
				const k = (h - CROUCH - AIR) / SETTLE;
				const s = Math.exp(-5 * k) * Math.cos(k * 16) * 0.16;
				sy -= s;
				sxz += s * 0.5;
				flap += Math.exp(-5 * k) * Math.cos(k * 14) * 0.35;
			} else {
				hop.current.start = -1;
			}
		}

		// Waddle: rock onto one foot and lift the other, with a little bob.
		const waddle = step * 0.15 * ai.gait;
		const bob = Math.abs(step) * 0.025 * ai.gait;

		const hoverScale = THREE.MathUtils.lerp(
			root.current.scale.x,
			hovered ? 1.05 : 1,
			smoothing,
		);
		walker.current.position.set(ai.x, ai.y, ai.z);
		root.current.scale.setScalar(hoverScale);
		root.current.position.y = lift + bob;
		body.current.rotation.set(0.06 * ai.gait, spin, waddle);
		body.current.scale.set(sxz, sy, sxz);

		const flapSmoothing = 1 - Math.exp(-14 * dt);
		ai.flapL = THREE.MathUtils.lerp(ai.flapL, flap - flapSwing, flapSmoothing);
		ai.flapR = THREE.MathUtils.lerp(ai.flapR, flap + flapSwing, flapSmoothing);
		rig.uFlap.value.set(ai.flapL, ai.flapR);
		const foot = 0.1 * ai.gait;
		rig.uFoot.value.set(Math.max(0, -step) * foot, Math.max(0, step) * foot);
	});

	return (
		<group ref={home} position={position}>
			<group ref={walker}>
				<group ref={root}>
					<group ref={look} rotation-order="YXZ">
						{/* pivot at the feet so squash, stretch and waddle look grounded */}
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
		</group>
	);
}

/**
 * Model-space masks for the flippers (thin plates on each side, hinged at
 * the shoulder) and feet (slabs under the body). Measured from the mesh.
 */
const LIMBS_GLSL = /* glsl */ `
uniform vec2 uFlap;
uniform vec2 uFoot;
float pengwuFlipperAngle(vec3 p) {
	float w = smoothstep(0.49, 0.58, abs(p.x))
		* (1.0 - smoothstep(0.14, 0.22, abs(p.z)))
		* (1.0 - smoothstep(0.06, 0.14, p.y));
	// Positive flap swings each flipper outwards and up.
	return (p.x > 0.0 ? uFlap.y : -uFlap.x) * w;
}
vec3 pengwuHinge(vec3 v, vec2 pivot, float angle) {
	vec2 d = v.xy - pivot;
	float c = cos(angle);
	float s = sin(angle);
	return vec3(pivot + vec2(c * d.x - s * d.y, s * d.x + c * d.y), v.z);
}
float pengwuFootWeight(vec3 p) {
	return (1.0 - smoothstep(-0.9, -0.8, p.y)) * smoothstep(0.03, 0.12, abs(p.x));
}
`;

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

useGLTF.preload("/pengwu/pengwu.gltf");
