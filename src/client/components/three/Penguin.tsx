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

/** One-off clips from clips.py, played over the idle/walk loop. */
type Move =
	| "Wave"
	| "Look"
	| "Point"
	| "Shrug"
	| "Scratch"
	| "Stretch"
	| "Hips"
	| "Hop"
	| "Dance";

/** What he says when clicked, and the gesture he says it with. */
const LINES: [string, Move][] = [
	["Noot noot!", "Hop"],
	["Hire me, maybe?", "Point"],
	["TypeScript and .NET are my two flippers.", "Shrug"],
	["Fish-driven development.", "Scratch"],
	["Ship it, then nap.", "Stretch"],
	["Again! Again!", "Hop"],
	["I've been told I'm a 10x waddler.", "Hips"],
];

const MODEL_SCALE = 0.7;
/** Model origin to soles, in scene units: leans and squashes pivot here. */
const FOOT_OFFSET = 0.95 * MODEL_SCALE;
/** Half the gap between the feet (scene units), to stand them on slopes. */
const FOOT_SPREAD = 0.2 * MODEL_SCALE;

// Hop timeline (seconds), matching HOP_* in blender/pudgy/clips.py, and peak
// height. Kept low so the penguin stays clear of the nav.
const CROUCH = 0.16;
const AIR = 0.5;
const SETTLE = 0.5;
const HOP_HEIGHT = 0.5;

// Standing pose: three-quarters on, upright with a slight lean towards the
// camera above.
const REST_YAW = (-45 * Math.PI) / 180;
const REST_PITCH = (8 * Math.PI) / 180;
const REST_ROLL = (4 * Math.PI) / 180;

// Wandering: scene units per second (the Walk clip's stride is authored for
// this speed, so its feet stay planted), how far from its spot it roams,
// and how fast it turns (rad/s).
const WALK_SPEED = 0.32;
const ROAM_RADIUS = 1.1;
const TURN_SPEED = 3.2;

/** Fade in / out (s) for each move over the base loop. */
const FADES: Record<Move, [number, number]> = {
	Wave: [0.12, 0.25],
	Look: [0.2, 0.3],
	Point: [0.1, 0.25],
	Shrug: [0.1, 0.25],
	Scratch: [0.12, 0.3],
	Stretch: [0.15, 0.35],
	Hips: [0.12, 0.3],
	Hop: [0.04, 0.15],
	Dance: [0.15, 0.25],
};
/** What he gets up to when left alone, and how often (relative). */
const IDLE_MOVES: [Move, number][] = [
	["Look", 0.35],
	["Stretch", 0.15],
	["Hips", 0.15],
	["Scratch", 0.15],
	["Shrug", 0.1],
	["Dance", 0.1],
];

// Gaze: how far the head turns before the body has to help (rad).
const HEAD_YAW_LIMIT = 0.55;
const HEAD_PITCH_UP = 0.35;
const HEAD_PITCH_DOWN = 0.12;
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
const parentInvQ = new THREE.Quaternion();
const gazeTarget = new THREE.Vector3();
const gazeFrom = new THREE.Vector3();
const footUp = new THREE.Vector3();
const groundNormal = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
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
	const blob = useRef<THREE.Mesh>(null);
	const hop = useRef({ start: -1, landed: false, pending: false });
	const messageIndex = useRef(0);
	const bubbleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const hasInteracted = useRef(false);
	const surface = useRef<Ground | null>(null);
	const brain = useRef({
		/** seconds of penguin time (pauses with the canvas) */
		clock: 0,
		mode: "idle" as "idle" | "walk",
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
		nextBlink: 3,
		waveReady: 0,
		wasHovered: false,
		clicks: 0,
		lookYaw: 0,
		lookPitch: 0,
		/** where it last wanted to look, to blink on big glances */
		gazeYaw: REST_YAW,
		lastBlink: 0,
		/** blinks timed to a move (e.g. on each head turn of Look) */
		blinkAt: [] as number[],
	});

	const [mixer] = useState(() => new THREE.AnimationMixer(scene));
	const actions = useMemo(() => {
		const map = new Map<string, THREE.AnimationAction>();
		for (const clip of animations) map.set(clip.name, mixer.clipAction(clip));
		return map;
	}, [animations, mixer]);
	const head = useMemo(
		() => scene.getObjectByName(bone("head")) ?? null,
		[scene],
	);
	const [headRest] = useState(() => head?.quaternion.clone());
	// The head's pose as the clips left it. The mixer only writes a bone when
	// its sampled value changes, so the gaze turn layered on top must be
	// undone before each update or it compounds frame after frame.
	const [headPose] = useState(() => head?.quaternion.clone());
	// Corrective shapes: the rig cuts the flippers free of the body, and as
	// an arm lifts the skin where it joined smooths out ("open.L"/"open.R",
	// see blender/pudgy/flippers.py), blended by how far the arm has turned
	// from its rest pose.
	const openShapes = useMemo(() => {
		const shapes: {
			mesh: THREE.Mesh;
			index: number;
			bone: THREE.Object3D;
			rest: THREE.Quaternion;
		}[] = [];
		scene.traverse((object) => {
			if (!(object instanceof THREE.SkinnedMesh)) return;
			for (const side of ["L", "R"]) {
				const index = object.morphTargetDictionary?.[`open.${side}`];
				const arm = object.skeleton.getBoneByName(bone(`flipper.${side}`));
				if (index === undefined || !arm) continue;
				shapes.push({
					mesh: object,
					index,
					bone: arm,
					rest: restQuaternion(object.skeleton, arm),
				});
			}
		});
		return shapes;
	}, [scene]);
	// Feet get the same treatment: lifted onto sloping ice after the clips.
	const feet = useMemo(
		() =>
			(["foot.L", "foot.R"] as const).map((name) => {
				const foot = scene.getObjectByName(bone(name)) ?? null;
				return {
					bone: foot,
					pose: foot?.position.clone() ?? new THREE.Vector3(),
				};
			}),
		[scene],
	);
	// Soft contact shadow under the feet, so he sits on the ice.
	const blobMap = useMemo(() => {
		const canvas = document.createElement("canvas");
		canvas.width = canvas.height = 64;
		const ctx = canvas.getContext("2d");
		if (ctx) {
			const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
			g.addColorStop(0, "rgba(10,20,40,1)");
			g.addColorStop(0.5, "rgba(10,20,40,0.55)");
			g.addColorStop(1, "rgba(10,20,40,0)");
			ctx.fillStyle = g;
			ctx.fillRect(0, 0, 64, 64);
		}
		return new THREE.CanvasTexture(canvas);
	}, []);
	const blobGeometry = useMemo(
		() => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
		[],
	);
	const [hovered, setHovered] = useState(false);
	// Text stays mounted while the bubble fades out; `open` drives visibility.
	const [bubble, setBubble] = useState({ id: 0, text: "", open: false });
	const introDone = useIntroDone();
	useCursor(hovered);
	// Html would otherwise mount into the event source (the scroll viewport)
	// and stay pinned on screen; keep it next to the canvas so it scrolls away.
	const gl = useThree((s) => s.gl);
	const camera = useThree((s) => s.camera);
	const [bubblePortal] = useState(() => ({
		current: gl.domElement.parentElement as HTMLElement,
	}));

	// Breathing layers on top of everything; the walk loop fades in with the
	// gait and the one-off moves take over from it.
	useEffect(() => {
		scene.traverse((object) => {
			if (!(object instanceof THREE.SkinnedMesh)) return;
			// Skinned poses (waves, stretches) reach outside the rest bounds.
			object.frustumCulled = false;
			object.castShadow = true;
		});
		const idle = actions.get("Idle");
		if (idle) {
			const clip = idle.getClip();
			if (clip.blendMode !== THREE.AdditiveAnimationBlendMode) {
				THREE.AnimationUtils.makeClipAdditive(clip);
			}
			idle.blendMode = THREE.AdditiveAnimationBlendMode;
			idle.play();
		}
		actions.get("Walk")?.setEffectiveWeight(0).play();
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
		let [line, move] = LINES[messageIndex.current % LINES.length];
		if (text) [line, move] = [text, "Hop"];
		else messageIndex.current += 1;
		if (fromClick) ai.clicks += 1;
		// Every fifth poke earns a dance.
		if (fromClick && ai.clicks % 5 === 0)
			[line, move] = ["Dance break!", "Dance"];
		say(line);
		if (move === "Hop") {
			hop.current.pending = true;
			hop.current.landed = false;
		} else if (!reduceMotion) {
			ai.queued = move;
		}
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
		// Animators blink on big head turns; Look turns at these times.
		if (name === "Look") ai.blinkAt = [ai.clock + 0.08, ai.clock + 1.38];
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

	const decide = (t: number, g: Ground | null) => {
		const ai = brain.current;
		const roll = Math.random();
		if (roll < 0.45 && g && pickTarget(g)) {
			ai.mode = "walk";
			return;
		}
		if (roll > 0.9) {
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

	// Dev-only handle for scripted animation checks; stripped from builds.
	if (import.meta.env.DEV) {
		(window as unknown as { __pengwu?: unknown }).__pengwu = {
			brain,
			play: (move: Move) => {
				brain.current.queued = move;
			},
			walkTo: (x: number, z: number) => {
				Object.assign(brain.current, { tx: x, tz: z, mode: "walk" });
			},
			/** where the penguin's head is on screen, in CSS pixels */
			onScreen: () => {
				if (!head) return null;
				const v = head.getWorldPosition(new THREE.Vector3()).project(camera);
				const rect = gl.domElement.getBoundingClientRect();
				return [
					rect.left + ((v.x + 1) / 2) * rect.width,
					rect.top + ((1 - v.y) / 2) * rect.height,
				];
			},
			/** render only a region round the penguin, `factor` times closer */
			zoom: (factor: number) => {
				if (!head || !(camera instanceof THREE.PerspectiveCamera)) return;
				camera.clearViewOffset();
				const rect = gl.domElement.getBoundingClientRect();
				const v = head.getWorldPosition(new THREE.Vector3()).project(camera);
				const w = rect.width / factor;
				const h = rect.height / factor;
				const x = ((v.x + 1) / 2) * rect.width - w / 2;
				const y = ((1 - v.y) / 2) * rect.height - h * 0.3;
				camera.setViewOffset(rect.width, rect.height, x, y, w, h);
			},
			/** which rig parts the code found, and the open shapes' influence */
			rig: () => ({
				head: !!head,
				feet: feet.map((f) => !!f.bone),
				open: openShapes.map(
					(o) => o.mesh.morphTargetInfluences?.[o.index] ?? null,
				),
			}),
			/** head's turn relative to its rest pose, in degrees */
			headTwist: () =>
				head && headRest
					? THREE.MathUtils.radToDeg(head.quaternion.angleTo(headRest))
					: null,
			hold: () => {
				brain.current.until = Number.POSITIVE_INFINITY;
				brain.current.nextBlink = Number.POSITIVE_INFINITY;
			},
		};
	}

	useFrame((state, delta) => {
		const w = walker.current;
		const r = root.current;
		const lk = look.current;
		if (!w || !r || !lk) return;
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
		if (hovered && !ai.wasHovered && alive) {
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
		let speed = 0;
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
					// Ease in and out of each leg.
					const pace = WALK_SPEED * Math.min(1, dist / 0.15 + 0.3);
					const step = Math.min(dist, pace * dt * facing * ai.gait);
					ai.x += (dx / dist) * step;
					ai.z += (dz / dist) * step;
					speed = step / dt;
				}
			}
		} else if (!hopping) {
			// Standing: three-quarters on, turning part of the way towards
			// wherever it's looking once the head alone can't reach.
			const reach = angleTo(REST_YAW, ai.gazeYaw);
			const excess =
				Math.sign(reach) * Math.max(0, Math.abs(reach) - HEAD_YAW_LIMIT * 0.6);
			ai.yaw += angleTo(ai.yaw, REST_YAW + excess) * (1 - Math.exp(-2.5 * dt));
		}
		ai.gait = THREE.MathUtils.lerp(
			ai.gait,
			walking ? 1 : 0,
			1 - Math.exp(-6 * dt),
		);

		// Stand on the ice: the soles sit on the lower foot's spot and the
		// uphill foot is lifted onto the slope (see below), relative to where
		// he was placed.
		let footLift = 0;
		let uphill = 0;
		if (g) {
			const [hx, , hz] = position;
			const fx = Math.cos(ai.yaw) * FOOT_SPREAD;
			const fz = -Math.sin(ai.yaw) * FOOT_SPREAD;
			const left = g.height(hx + ai.x + fx, hz + ai.z + fz);
			const right = g.height(hx + ai.x - fx, hz + ai.z - fz);
			const base = g.height(hx, hz);
			if ([left, right, base].every(Number.isFinite)) {
				ai.y = THREE.MathUtils.lerp(
					ai.y,
					Math.min(left, right) - base,
					1 - Math.exp(-12 * dt),
				);
				footLift = Math.abs(left - right);
				uphill = left > right ? 0 : 1;
			}
		}

		// --- Animation clips --------------------------------------------
		let moveWeight = 0;
		if (ai.move) {
			const action = actions.get(ai.move);
			const duration = action?.getClip().duration ?? 0;
			if (!action?.isRunning() || action.time >= duration) {
				action?.stop();
				ai.move = null;
			} else {
				const [fadeIn, fadeOut] = FADES[ai.move];
				moveWeight = clamp01(
					Math.min(action.time / fadeIn, (duration - action.time) / fadeOut),
				);
				action.setEffectiveWeight(moveWeight);
			}
		}
		const walk = actions.get("Walk");
		if (walk) {
			walk.setEffectiveWeight(ai.gait * (1 - moveWeight));
			// Step at the pace it's actually moving so planted feet don't
			// skate; shuffle a little slower when turning on the spot.
			walk.timeScale =
				speed > 0 ? THREE.MathUtils.clamp(speed / WALK_SPEED, 0.5, 1.2) : 0.7;
		}

		const blinkDue = ai.blinkAt.length > 0 && t >= ai.blinkAt[0];
		if (alive && (t > ai.nextBlink || blinkDue) && t - ai.lastBlink > 0.25) {
			actions.get("Blink")?.reset().setLoop(THREE.LoopOnce, 1).play();
			ai.lastBlink = t;
			if (blinkDue) ai.blinkAt.shift();
			// Now and then a quick double blink.
			ai.nextBlink = t + (Math.random() < 0.2 ? 0.35 : random(2.2, 5.5));
		}
		// Clean clip pose first (see headPose), then sample the clips.
		if (head && headPose) head.quaternion.copy(headPose);
		for (const foot of feet) foot.bone?.position.copy(foot.pose);
		if (!reduceMotion) mixer.update(dt);
		if (head && headPose) headPose.copy(head.quaternion);
		for (const foot of feet) if (foot.bone) foot.pose.copy(foot.bone.position);
		for (const shape of openShapes) {
			const lifted = shape.bone.quaternion.angleTo(shape.rest);
			const influences = shape.mesh.morphTargetInfluences;
			if (influences) {
				influences[shape.index] = THREE.MathUtils.smoothstep(
					lifted,
					0.06,
					0.45,
				);
			}
		}

		// --- Body -------------------------------------------------------
		const stand = 1 - ai.gait;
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
		if (hopping) {
			if (h >= CROUCH && h < CROUCH + AIR) {
				const k = (h - CROUCH) / AIR;
				lift = 4 * k * (1 - k) * HOP_HEIGHT;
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

		// Lift the uphill foot by the slope between the feet, along the
		// model's up as seen from the foot bone's parent.
		const foot = feet[uphill].bone;
		if (foot?.parent && footLift > 0.002 && !hopping) {
			foot.parent.getWorldQuaternion(parentQ).invert();
			lk.getWorldQuaternion(lookQ);
			footUp
				.copy(UP)
				.applyQuaternion(lookQ)
				.applyQuaternion(parentQ)
				.multiplyScalar(footLift / MODEL_SCALE);
			foot.position.add(footUp);
		}

		// Contact shadow: lies on the ice, fades and shrinks as he hops.
		const shadow = blob.current;
		if (shadow && g) {
			const [hx, , hz] = position;
			g.normal(hx + ai.x, hz + ai.z, groundNormal);
			shadow.quaternion.setFromUnitVectors(UP, groundNormal);
			const away = clamp01(lift / HOP_HEIGHT);
			shadow.scale.set(0.9 * (1 - away * 0.35), 1, 0.75 * (1 - away * 0.35));
			(shadow.material as THREE.MeshBasicMaterial).opacity =
				0.55 * (1 - away * 0.6);
		}

		// --- Gaze -------------------------------------------------------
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
			// Heading towards it in the walker's frame, where ai.yaw lives.
			w.worldToLocal(gazeTarget.copy(lookAt));
			w.worldToLocal(gazeFrom.copy(headPos));
			gazeTarget.sub(gazeFrom);
			const gaze = Math.atan2(gazeTarget.x, gazeTarget.z);
			// A big change of target gets a blink, like a glance.
			if (
				Math.abs(angleTo(ai.gazeYaw, gaze)) > 0.6 &&
				ai.blinkAt.length === 0 &&
				t - ai.lastBlink > 1
			) {
				ai.blinkAt.push(t);
			}
			ai.gazeYaw += angleTo(ai.gazeYaw, gaze) * (1 - Math.exp(-4 * dt));
			// The head covers what's left after the body's turn, within a
			// comfortable neck range; pitch comes from the tilted look frame.
			lk.worldToLocal(lookAt);
			lk.worldToLocal(headPos);
			lookAt.sub(headPos);
			const yaw = THREE.MathUtils.clamp(
				angleTo(ai.yaw, ai.gazeYaw),
				-HEAD_YAW_LIMIT,
				HEAD_YAW_LIMIT,
			);
			const pitch = THREE.MathUtils.clamp(
				-Math.atan2(lookAt.y, Math.hypot(lookAt.x, lookAt.z)),
				-HEAD_PITCH_UP,
				HEAD_PITCH_DOWN,
			);
			// Let the clips have the head while it's busy.
			const want = hopping ? 0 : stand * (1 - moveWeight * 0.85);
			const follow = 1 - Math.exp(-6 * dt);
			ai.lookYaw = THREE.MathUtils.lerp(ai.lookYaw, yaw * want, follow);
			ai.lookPitch = THREE.MathUtils.lerp(ai.lookPitch, pitch * want, follow);
			// Turn in the look group's axes, expressed in the bone's, on top of
			// the clip pose restored above.
			lk.getWorldQuaternion(lookQ).invert();
			head.parent.getWorldQuaternion(parentQ).premultiply(lookQ);
			turnQ.setFromEuler(lookEuler.set(ai.lookPitch, ai.lookYaw, 0));
			turnQ.premultiply(parentInvQ.copy(parentQ).invert()).multiply(parentQ);
			head.quaternion.premultiply(turnQ);
		}
	});

	return (
		<group ref={home} position={position}>
			<group ref={walker}>
				{/* Everything below pivots at the soles, so leaning, squashing
				    and the hover pop keep his feet on the ice. */}
				<group position={[0, -FOOT_OFFSET, 0]}>
					<mesh ref={blob} geometry={blobGeometry} position={[0, 0.035, 0]}>
						<meshBasicMaterial
							map={blobMap}
							transparent
							depthWrite={false}
							polygonOffset
							polygonOffsetFactor={-2}
						/>
					</mesh>
					<group ref={root}>
						<group ref={look} rotation-order="YXZ">
							<primitive
								object={scene}
								scale={MODEL_SCALE}
								position={[0, FOOT_OFFSET, 0]}
							/>
							{/* Invisible hit capsule: raycasting the skinned mesh would
						    skin every vertex on each pointer move. */}
							{/* biome-ignore lint/a11y/noStaticElementInteractions: three.js object, not DOM; keyboard users get the same hop from the "Waddle this way" button */}
							<mesh
								visible={false}
								position={[0, FOOT_OFFSET - 0.02, 0]}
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

/** A rig bone's name as three.js sees it: GLTFLoader strips characters
 * that are reserved in animation track paths, so "flipper.L" loads as
 * "flipperL". */
const bone = (name: string) => THREE.PropertyBinding.sanitizeNodeName(name);

/** A bone's local rotation in the bind pose, from the skeleton's inverse
 * bind matrices (its current rotation may already be animated). */
function restQuaternion(skeleton: THREE.Skeleton, joint: THREE.Object3D) {
	const self =
		skeleton.boneInverses[skeleton.bones.indexOf(joint as THREE.Bone)];
	const parentIndex = skeleton.bones.indexOf(joint.parent as THREE.Bone);
	const local = self.clone().invert();
	if (parentIndex >= 0) local.premultiply(skeleton.boneInverses[parentIndex]);
	const rest = new THREE.Quaternion();
	local.decompose(new THREE.Vector3(), rest, new THREE.Vector3());
	return rest;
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
