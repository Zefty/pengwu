import { useFrame, useThree } from "@react-three/fiber";
import { useRef } from "react";
import type * as THREE from "three";

export function ResponsiveContainer({
	children,
}: {
	children?: React.ReactNode;
}) {
	const { size } = useThree();
	let scale = 0.6;
	let position = [0, -0.9, 0] as [number, number, number];

	if (size.width >= 1920) {
		scale = 1;
		position = [5, 0, 0];
	} else if (size.width >= 1280) {
		scale = 0.85;
		position = [4, 0, 0];
	} else if (size.width >= 1024) {
		scale = 0.75;
		position = [3, 0, 0];
	} else if (size.width >= 768) {
		scale = 0.7;
		position = [1.5, -0.6, 0];
	}
	return (
		<group scale={scale} position={position}>
			{children}
		</group>
	);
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
