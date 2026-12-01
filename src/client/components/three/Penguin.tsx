import { Html, useCursor, useGLTF } from "@react-three/drei";
import { type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useIntroDone } from "@/client/lib/intro";
import { penguinBus } from "@/client/lib/penguinBus";
import { buildGround, type Ground } from "./Ground";
import type { FloatBus } from "./Utils";

/** Rigged and animated by blender/pudgy/rig_pudgy.py. */
const MODEL_URL = "/pengwu/pengwu.glb";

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

// Hop timeline (seconds), matching the Hop clip, and peak height. Kept low
// so the penguin stays clear of the nav with the berg near the top.
const CROUCH = 0.14;
const AIR = 0.55;
const SETTLE = 0.5;
const HOP_HEIGHT = 0.5;

// Belly slide, matching SLIDE in the rig script: it glides between the dive
// and the push back up, covering this much ice.
const SLIDE_DIVE = 0.55;
const SLIDE_GLIDE_END = 2.2;
const SLIDE_DISTANCE = 0.7;

// Standing pose: three-quarters on, leaning towards the camera above.
const REST_YAW = (-45 * Math.PI) / 180;
const REST_PITCH = (20 * Math.PI) / 180;
const REST_ROLL = (10 * Math.PI) / 180;

// Wandering: scene units per second, how far from its spot it roams, and
// how fast it turns (rad/s).
const WALK_SPEED = 0.32;
const ROAM_RADIUS = 1.1;
const TURN_SPEED = 3.2;

/** One-off clips played over the idle/walk loop, with fade in/out (s). */
type Move = "Wave" | "Flap" | "Look" | "Hop" | "Slide" | "Dance";
const FADES: Record<Move, [number, number]> = {
	Wave: [0.15, 0.25],
	Flap: [0.1, 0.2],
	Look: [0.2, 0.3],
	Hop: [0.04, 0.15],
	Slide: [0.15, 0.3],
	Dance: [0.15, 0.25],
};
/** What it gets up to when idle, and how often (relative). */
const IDLE_MOVES: [Move, number][] = [
	["Look", 0.4],
	["Flap", 0.25],
	["Wave", 0.2],
	["Dance", 0.15],
];

const easeInOutCubic = (t: number) =>
	t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
/** shortest signed angle from `from` to `to` */
const angleTo = (from: number, to: number) =>
	Math.atan2(Math.sin(to - from), Math.cos(to - from));
const random = (min: number, max: number) => min + Math.random() * (max - min);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

const ray = new THREE.Raycaster();
const headPos = new THREE.Vector3();
const lookAt = new THREE.Vector3();
const lookQ = new THREE.Quaternion();
const parentQ = new THREE.Quaternion();
const turnQ = new THREE.Quaternion();
const lookEuler = new THREE.Euler(0, 0, 0, "YXZ");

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
	const { scene, animations } = useGLTF(MODEL_URL);
	const home = useRef<THREE.Group>(null);
	const walker = useRef<THREE.Group>(null);
	const root = useRef<THREE.Group>(null);
	const look = useRef<THREE.Group>(null);
	const spinner = useRef<THREE.Group>(null);
	const hop = useRef({ start: -1, landed: false, pending: false });
	const messageIndex = useRef(0);
	const bubbleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const hasInteracted = useRef(false);
	const surface = useRef<Ground | null>(null);
	const brain = useRef({
		/** seconds of penguin time (pauses with the canvas) */
		clock: 0,
		mode: "idle" as "idle" | "walk" | "slide",
		/** when the current idle spell ends */
		until: 4,
		/** offset from home, where it's heading, and its height on the ice */
		x: 0,
		z: 0,
		tx: 0,
		tz: 0,
		y: 0,
		yaw: REST_YAW,
		/** 0..1 blend from standing to walking */
		gait: 0,
		move: null as Move | null,
		lastMove: null as Move | null,
		/** a move asked for from outside the frame loop */
		queued: null as Move | null,
		slide: { heading: 0, fromX: 0, fromZ: 0, started: false },
		nextBlink: 3,
		waveReady: 0,
		wasHovered: false,
		clicks: 0,
		lookYaw: 0,
		lookPitch: 0,
	});

	const [mixer] = useState(() => new THREE.AnimationMixer(scene));
	const actions = useMemo(() => {
		const map = new Map<string, THREE.AnimationAction>();
		for (const clip of animations) map.set(clip.name, mixer.clipAction(clip));
		return map;
	}, [animations, mixer]);
	const head = useMemo(() => scene.getObjectByName("head") ?? null, [scene]);
	const [headRest] = useState(() => head?.quaternion.clone());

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

	// Idle and walk loop underneath everything, cross-faded by the gait.
	useEffect(() => {
		scene.traverse((object) => {
			// Skinned poses (slides, waves) reach outside the rest bounds.
			if (object instanceof THREE.SkinnedMesh) object.frustumCulled = false;
		});
		for (const name of ["Idle", "Walk"]) {
			const action = actions.get(name);
			action?.setEffectiveWeight(name === "Idle" ? 1 : 0).play();
		}
		return () => {
			mixer.stopAllAction();
		};
	}, [scene, actions, mixer]);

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

	const react = (text?: string, fromClick = false) => {
		hasInteracted.current = true;
		const ai = brain.current;
		if (hop.current.start >= 0 && !hop.current.landed) return; // mid-air
		const next = text ?? MESSAGES[messageIndex.current % MESSAGES.length];
		if (!text) messageIndex.current += 1;
		if (ai.mode === "slide") {
			say(next); // too busy sliding to hop
			return;
		}
		if (fromClick) ai.clicks += 1;
		// Every fifth poke earns a dance instead of a hop.
		if (fromClick && ai.clicks % 5 === 0 && !reduceMotion) {
			say("Dance break!");
			ai.queued = "Dance";
			return;
		}
		say(next);
		hop.current.pending = true;
		hop.current.landed = false;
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

	// biome-ignore lint/correctness/useExhaustiveDependencies: `react` only touches refs and state setters
	useEffect(() => penguinBus.subscribe((cmd) => react(cmd.say)), []);
	useEffect(() => () => clearTimeout(bubbleTimer.current), []);

	const onClick = (e: ThreeEvent<MouseEvent>) => {
		e.stopPropagation();
		react(undefined, true);
	};

	const playMove = (name: Move) => {
		const ai = brain.current;
		const action = actions.get(name);
		if (!action) return 0;
		if (ai.move && ai.move !== name) actions.get(ai.move)?.stop();
		action.reset();
		action.setLoop(THREE.LoopOnce, 1);
		action.clampWhenFinished = true;
		action.setEffectiveWeight(0).play();
		ai.move = name;
		ai.lastMove = name;
		return action.getClip().duration;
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

	/** A direction with a clear run of ice for a belly slide. */
	const pickSlide = (g: Ground) => {
		const ai = brain.current;
		const [hx, , hz] = position;
		for (let attempt = 0; attempt < 10; attempt++) {
			const heading = random(-Math.PI, Math.PI);
			const reach = SLIDE_DISTANCE + 0.1;
			const x = ai.x + Math.sin(heading) * reach;
			const z = ai.z + Math.cos(heading) * reach;
			if (Math.hypot(x, z) > ROAM_RADIUS) continue;
			if (!g.clear(hx + ai.x, hz + ai.z, hx + x, hz + z)) continue;
			ai.slide = { heading, fromX: ai.x, fromZ: ai.z, started: false };
			return true;
		}
		return false;
	};

	const decide = (t: number, g: Ground | null) => {
		const ai = brain.current;
		const roll = Math.random();
		if (roll < 0.45 && g && pickTarget(g)) {
			ai.mode = "walk";
			return;
		}
		if (roll < 0.57 && g && pickSlide(g)) {
			ai.mode = "slide";
			return;
		}
		if (roll > 0.92) {
			ai.until = t + random(1.5, 3.5); // just stand there a while
			return;
		}
		const options = IDLE_MOVES.filter(([m]) => m !== ai.lastMove);
		let pick = random(
			0,
			options.reduce((sum, [, weight]) => sum + weight, 0),
		);
		let move = options[0][0];
		for (const [option, weight] of options) {
			move = option;
			pick -= weight;
			if (pick <= 0) break;
		}
		ai.until = t + playMove(move) + random(1.5, 3.5);
	};

	useFrame((state, delta) => {
		const w = walker.current;
		const r = root.current;
		const lk = look.current;
		const sp = spinner.current;
		if (!w || !r || !lk || !sp) return;
		const dt = Math.min(delta, 1 / 20);
		const ai = brain.current;
		ai.clock += dt;
		const t = ai.clock;
		const g = surface.current;
		const smoothing = 1 - Math.exp(-8 * dt);
		const alive = !reduceMotion && introDone;

		// --- Requests from clicks and buttons ---------------------------
		if (hop.current.pending) {
			hop.current.pending = false;
			hop.current.start = t;
			if (!reduceMotion) playMove("Hop");
		}
		const h = hop.current.start >= 0 ? t - hop.current.start : -1;
		if (h >= 0 && reduceMotion) hop.current.start = -1;
		const hopping = h >= 0 && !reduceMotion;
		if (ai.queued) {
			if (ai.mode === "walk") ai.mode = "idle";
			ai.until = t + playMove(ai.queued) + random(1.5, 3);
			ai.queued = null;
		}

		// --- Decide what to do next -------------------------------------
		// Say hello to whoever hovers over it.
		if (hovered && !ai.wasHovered && alive && ai.mode !== "slide") {
			if (!ai.move && t > ai.waveReady) {
				ai.mode = "idle";
				playMove("Wave");
				ai.waveReady = t + 8;
			}
		}
		ai.wasHovered = hovered;
		if (hovered && ai.mode === "walk") ai.mode = "idle";
		if (hovered) ai.until = Math.max(ai.until, t + 1.2);
		else if (alive && ai.mode === "idle" && !ai.move && t > ai.until) {
			decide(t, g);
		}

		// --- Move -------------------------------------------------------
		let walking = false;
		const turnTowards = (heading: number) => {
			const turn = angleTo(ai.yaw, heading);
			ai.yaw += Math.sign(turn) * Math.min(Math.abs(turn), TURN_SPEED * dt);
			return turn;
		};
		if (ai.mode === "walk" && !hopping) {
			const dx = ai.tx - ai.x;
			const dz = ai.tz - ai.z;
			const dist = Math.hypot(dx, dz);
			if (dist < 0.01) {
				ai.mode = "idle";
				ai.until = t + random(2, 5);
			} else {
				// Shuffle round on the spot first, then set off.
				const facing = Math.cos(turnTowards(Math.atan2(dx, dz)));
				walking = true;
				if (facing > 0.7) {
					// Ease in and out of each leg so it doesn't skate.
					const speed = WALK_SPEED * Math.min(1, dist / 0.15 + 0.3);
					const step = Math.min(dist, speed * dt * facing * ai.gait);
					ai.x += (dx / dist) * step;
					ai.z += (dz / dist) * step;
				}
			}
		} else if (ai.mode === "slide") {
			const s = ai.slide;
			const action = actions.get("Slide");
			if (!s.started) {
				// Line up, then flop.
				walking = Math.abs(turnTowards(s.heading)) > 0.05;
				if (!walking) {
					s.started = true;
					s.fromX = ai.x;
					s.fromZ = ai.z;
					playMove("Slide");
				}
			} else if (action) {
				const u = clamp01(
					(action.time - SLIDE_DIVE) / (SLIDE_GLIDE_END - SLIDE_DIVE),
				);
				const along = SLIDE_DISTANCE * (1 - (1 - u) ** 2);
				ai.x = s.fromX + Math.sin(s.heading) * along;
				ai.z = s.fromZ + Math.cos(s.heading) * along;
			}
		} else if (!hopping) {
			// Standing: face the camera, drift a little with the cursor.
			const target = REST_YAW + state.pointer.x * Math.PI * 0.04;
			ai.yaw += angleTo(ai.yaw, target) * (1 - Math.exp(-5 * dt));
		}
		ai.gait = THREE.MathUtils.lerp(
			ai.gait,
			walking ? 1 : 0,
			1 - Math.exp(-6 * dt),
		);

		if (g) {
			// Follow the ice up and down, relative to where it was placed.
			const [hx, , hz] = position;
			const height = g.height(hx + ai.x, hz + ai.z);
			const base = g.height(hx, hz);
			if (Number.isFinite(height) && Number.isFinite(base)) {
				ai.y = THREE.MathUtils.lerp(
					ai.y,
					height - base,
					1 - Math.exp(-12 * dt),
				);
			}
		}

		// --- Animation clips --------------------------------------------
		let moveWeight = 0;
		if (ai.move) {
			const action = actions.get(ai.move);
			const duration = action?.getClip().duration ?? 0;
			if (!action?.isRunning() || action.time >= duration) {
				action?.stop();
				if (ai.move === "Slide") {
					ai.mode = "idle";
					ai.until = t + random(2, 4);
				}
				ai.move = null;
			} else {
				const [fadeIn, fadeOut] = FADES[ai.move];
				moveWeight = clamp01(
					Math.min(action.time / fadeIn, (duration - action.time) / fadeOut),
				);
				action.setEffectiveWeight(moveWeight);
			}
		}
		actions.get("Idle")?.setEffectiveWeight((1 - ai.gait) * (1 - moveWeight));
		actions.get("Walk")?.setEffectiveWeight(ai.gait * (1 - moveWeight));

		if (alive && t > ai.nextBlink) {
			actions.get("Blink")?.reset().setLoop(THREE.LoopOnce, 1).play();
			// Now and then a quick double blink.
			ai.nextBlink = t + (Math.random() < 0.2 ? 0.35 : random(2.2, 5.5));
		}
		if (!reduceMotion) mixer.update(dt);
		else if (head && headRest) head.quaternion.copy(headRest);

		// --- Body -------------------------------------------------------
		const sliding = ai.move === "Slide" ? moveWeight : 0;
		const stand = 1 - Math.max(ai.gait, sliding);
		lk.rotation.set(
			THREE.MathUtils.lerp(
				lk.rotation.x,
				(REST_PITCH + (hovered ? 0.12 : 0)) * stand,
				smoothing,
			),
			ai.yaw,
			THREE.MathUtils.lerp(lk.rotation.z, REST_ROLL * stand, smoothing),
		);

		let lift = 0;
		let spin = 0;
		if (hopping) {
			if (h >= CROUCH && h < CROUCH + AIR) {
				const k = (h - CROUCH) / AIR;
				lift = 4 * k * (1 - k) * HOP_HEIGHT;
				spin = easeInOutCubic(k) * Math.PI * 2;
			} else if (h >= CROUCH + AIR && h < CROUCH + AIR + SETTLE) {
				if (!hop.current.landed) {
					hop.current.landed = true;
					bus.kick(1, state.clock.getElapsedTime());
				}
			} else if (h >= CROUCH + AIR + SETTLE) {
				hop.current.start = -1;
			}
		}
		w.position.set(ai.x, ai.y, ai.z);
		r.position.y = lift;
		r.scale.setScalar(
			THREE.MathUtils.lerp(r.scale.x, hovered ? 1.05 : 1, smoothing),
		);
		sp.rotation.y = spin;

		// --- Head follows the cursor ------------------------------------
		if (head?.parent) {
			// Halfway between the viewer and a point under the cursor (about
			// as far away as the penguin), so it engages with whoever's
			// looking and glances after the pointer, without staring at the
			// ice when the cursor sits down on the copy.
			ray.setFromCamera(state.pointer, state.camera);
			head.getWorldPosition(headPos);
			lookAt
				.copy(ray.ray.direction)
				.multiplyScalar(state.camera.position.distanceTo(headPos))
				.add(ray.ray.origin)
				.lerp(state.camera.position, 0.5);
			lk.worldToLocal(lookAt);
			lk.worldToLocal(headPos);
			lookAt.sub(headPos);
			const yaw = THREE.MathUtils.clamp(
				Math.atan2(lookAt.x, lookAt.z),
				-1.1,
				1.1,
			);
			const pitch = THREE.MathUtils.clamp(
				-Math.atan2(lookAt.y, Math.hypot(lookAt.x, lookAt.z)),
				-0.5,
				0.15,
			);
			// Let the clips have the head while it's busy.
			const want = hopping ? 0 : stand * (1 - moveWeight * 0.85);
			const follow = 1 - Math.exp(-6 * dt);
			ai.lookYaw = THREE.MathUtils.lerp(ai.lookYaw, yaw * want, follow);
			ai.lookPitch = THREE.MathUtils.lerp(ai.lookPitch, pitch * want, follow);
			// Turn in the look group's axes, then express that in the bone's.
			lk.getWorldQuaternion(lookQ).invert();
			head.parent.getWorldQuaternion(parentQ).premultiply(lookQ);
			turnQ.setFromEuler(lookEuler.set(ai.lookPitch, ai.lookYaw, 0));
			turnQ.premultiply(parentQ.clone().invert()).multiply(parentQ);
			head.quaternion.premultiply(turnQ);
		}
	});

	return (
		<group ref={home} position={position}>
			<group ref={walker}>
				<group ref={root}>
					<group ref={look} rotation-order="YXZ">
						<group ref={spinner}>
							<primitive object={scene} scale={MODEL_SCALE} />
							{/* Invisible hit capsule: raycasting the skinned mesh would
							    skin every vertex on each pointer move. */}
							{/* biome-ignore lint/a11y/noStaticElementInteractions: three.js object, not DOM; keyboard users get the same hop from the "Waddle this way" button */}
							<mesh
								visible={false}
								position={[0, -0.02, 0]}
								onClick={onClick}
								onPointerOver={(e: ThreeEvent<PointerEvent>) => {
									e.stopPropagation();
									setHovered(true);
								}}
								onPointerOut={() => setHovered(false)}
							>
								<capsuleGeometry args={[0.38, 0.52, 4, 12]} />
							</mesh>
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

useGLTF.preload(MODEL_URL);
