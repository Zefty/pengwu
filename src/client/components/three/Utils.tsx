import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import * as THREE from "three";

// Size of the iceberg + penguin as seen by the camera at scale 1 (world
// units), and how far its visual centre sits from the group origin.
const CONTENT_WIDTH = 8.6;
const CONTENT_HEIGHT = 6.8;
const CONTENT_OFFSET_RIGHT = 0.5;
const CONTENT_OFFSET_UP = -0.35;

/**
 * Fits the scene into a DOM element ("slot") that the page layout reserves
 * for it, so the iceberg sits wherever CSS puts the slot at every screen
 * size and never ends up behind the copy.
 */
export function FitToSlot({
	slotId,
	children,
}: {
	slotId: string;
	children?: React.ReactNode;
}) {
	const ref = useRef<THREE.Group>(null);
	const camera = useThree((s) => s.camera);
	const gl = useThree((s) => s.gl);
	const size = useThree((s) => s.size);

	useEffect(() => {
		const slot = document.getElementById(slotId);
		const group = ref.current;
		if (!slot || !group) return;
		// Re-run after R3F resizes the canvas so the camera aspect is current.
		if (!size.width || !size.height) return;
		const persp = camera as THREE.PerspectiveCamera;

		const fitToSlot = () => {
			const s = slot.getBoundingClientRect();
			const c = gl.domElement.getBoundingClientRect();
			if (!c.width || !c.height || !s.width || !s.height) return;
			persp.updateMatrixWorld();

			// Slot centre → point on the plane through the origin facing the camera.
			const ndc = new THREE.Vector3(
				((s.left + s.width / 2 - c.left) / c.width) * 2 - 1,
				-((s.top + s.height / 2 - c.top) / c.height) * 2 + 1,
				0.5,
			).unproject(persp);
			const dir = ndc.sub(persp.position).normalize();
			const forward = new THREE.Vector3();
			persp.getWorldDirection(forward);
			const t = -persp.position.dot(forward) / dir.dot(forward);
			const point = persp.position.clone().add(dir.multiplyScalar(t));

			// World units per CSS pixel at that depth.
			const depth = persp.position.length();
			const worldPerPx =
				(2 * depth * Math.tan(THREE.MathUtils.degToRad(persp.fov / 2))) /
				c.height;
			const scale = Math.min(
				(s.width * worldPerPx) / CONTENT_WIDTH,
				(s.height * worldPerPx) / CONTENT_HEIGHT,
			);

			const right = new THREE.Vector3(1, 0, 0).applyQuaternion(
				persp.quaternion,
			);
			const up = new THREE.Vector3(0, 1, 0).applyQuaternion(persp.quaternion);
			point
				.addScaledVector(right, -CONTENT_OFFSET_RIGHT * scale)
				.addScaledVector(up, -CONTENT_OFFSET_UP * scale);

			group.position.copy(point);
			group.scale.setScalar(scale);
		};

		fitToSlot();
		const observer = new ResizeObserver(fitToSlot);
		observer.observe(slot);
		observer.observe(gl.domElement);
		// The slot can move without resizing (e.g. web fonts reflow the copy).
		if (slot.parentElement) observer.observe(slot.parentElement);
		return () => observer.disconnect();
	}, [slotId, camera, gl, size]);

	return <group ref={ref}>{children}</group>;
}

/** Lifts the scene as the page scrolls so the iceberg drifts out of view. */
export function ParallaxGroup({
	scrollRef,
	strength = 0.012,
	children,
}: {
	scrollRef: React.RefObject<HTMLDivElement | null>;
	strength?: number;
	children: React.ReactNode;
}) {
	const ref = useRef<THREE.Group>(null);

	useFrame(() => {
		if (!scrollRef.current || !ref.current) return;
		ref.current.position.y = scrollRef.current.scrollTop * strength;
	});

	return <group ref={ref}>{children}</group>;
}

/**
 * Shared physics for the floating iceberg: a damped spring the penguin can
 * "kick" when it lands, so the berg dips and rocks under its weight.
 */
export type FloatBus = {
	y: number;
	vy: number;
	tilt: number;
	vTilt: number;
	splashAt: number;
	kick: (strength: number, now: number) => void;
};

export function createFloatBus(): FloatBus {
	return {
		y: 0,
		vy: 0,
		tilt: 0,
		vTilt: 0,
		splashAt: -100,
		kick(strength, now) {
			this.vy -= 0.9 * strength;
			this.vTilt += 0.35 * strength;
			this.splashAt = now;
		},
	};
}

export function FloatingRig({
	bus,
	reduceMotion,
	children,
}: {
	bus: FloatBus;
	reduceMotion: boolean;
	children: React.ReactNode;
}) {
	const ref = useRef<THREE.Group>(null);

	useFrame((state, delta) => {
		if (!ref.current) return;
		const dt = Math.min(delta, 1 / 30);
		const t = state.clock.getElapsedTime();

		// Damped springs back to rest (stiffness k, damping c).
		const k = 38;
		const c = 5.5;
		bus.vy += (-k * bus.y - c * bus.vy) * dt;
		bus.y += bus.vy * dt;
		bus.vTilt += (-k * bus.tilt - c * bus.vTilt) * dt;
		bus.tilt += bus.vTilt * dt;

		const idle = reduceMotion ? 0 : 1;
		ref.current.position.y =
			Math.sin(t * Math.PI * 2 * 0.18) * 0.1 * idle + bus.y * 0.25;
		ref.current.rotation.x = Math.sin(t * 0.8) * 0.025 * idle + bus.tilt * 0.12;
		ref.current.rotation.z =
			Math.sin(t * 0.6 + 1.2) * 0.03 * idle - bus.tilt * 0.08;
	});

	return <group ref={ref}>{children}</group>;
}
