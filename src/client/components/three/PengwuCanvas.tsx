import { Environment, Sparkles } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import { useInView, useReducedMotion } from "motion/react";
import { Suspense, useRef, useState } from "react";
import * as THREE from "three";
import { IceBerg } from "./Assets";
import { PudgyPenguin } from "./Penguin";
import { createFloatBus, FitToSlot, FloatingRig } from "./Utils";
import { createWaterLevel, type Footprint, Water } from "./Water";

// Sea level in scene units, and the point behind the berg that the
// background's horizon passes through, so the iceberg floats in its sea.
const WATER_Y = 1.0;
const WATER_OUTER = 5;
const HORIZON_POINT: [number, number, number] = [
	0,
	WATER_Y,
	-WATER_OUTER * 0.7,
];

export function PengwuCanvas({
	containerRef,
	slotId,
}: {
	containerRef: React.RefObject<HTMLDivElement | null>;
	/** id of the element the hero layout reserves for the iceberg */
	slotId: string;
}) {
	const wrapperRef = useRef<HTMLDivElement>(null);
	const [bus] = useState(createFloatBus);
	const [footprint, setFootprint] = useState<Footprint | null>(null);
	const [berg, setBerg] = useState<THREE.Object3D | null>(null);
	const [level] = useState(createWaterLevel);
	const [moonTarget] = useState(() => new THREE.Object3D());
	const reduceMotion = useReducedMotion() ?? false;
	// Stop rendering entirely once the hero is scrolled out of view.
	const inView = useInView(wrapperRef, { root: containerRef, margin: "0px" });

	return (
		<div ref={wrapperRef} className="absolute inset-0 -z-10" aria-hidden>
			<Canvas
				// PCF: the soft variant is gone from three.js and only warns.
				shadows="percentage"
				frameloop={inView ? "always" : "never"}
				dpr={[1, 1.75]}
				// Content sits on top of the canvas, so listen on the scroll
				// container and map pointer coords against the canvas rect itself
				// (R3F's default uses offsetX of whatever element was hovered).
				eventSource={containerRef as React.RefObject<HTMLElement>}
				onCreated={(state) => {
					state.setEvents({
						compute: (event, s) => {
							const rect = s.gl.domElement.getBoundingClientRect();
							s.pointer.set(
								((event.clientX - rect.left) / rect.width) * 2 - 1,
								-((event.clientY - rect.top) / rect.height) * 2 + 1,
							);
							s.raycaster.setFromCamera(s.pointer, s.camera);
						},
					});
				}}
				camera={{ position: [0, 5, 10], fov: 50 }}
			>
				<Suspense fallback={null}>
					{/* Dim fill only: at full strength the sunset IBL flattens the
					    berg into a white blob and swallows the penguin's belly. */}
					<Environment preset="sunset" environmentIntensity={0.35} />
					{/* Aurora rim from behind to separate edges from the sea. */}
					<directionalLight
						position={[-6, 3, -4]}
						intensity={1.4}
						color="#9fe8ff"
					/>
					<FitToSlot slotId={slotId} horizonPoint={HORIZON_POINT}>
						{/* Moonlight key from the moon's side (upper right) for shape;
						    it lives with the scene so its shadow frame follows the
						    berg wherever the layout puts it. */}
						<primitive object={moonTarget} position={[0, 1.5, 0]} />
						<directionalLight
							position={[6, 8.5, 4]}
							target={moonTarget}
							intensity={2.2}
							color="#dce6ff"
							castShadow
							shadow-mapSize={[1024, 1024]}
							shadow-camera-left={-3}
							shadow-camera-right={3}
							shadow-camera-top={3}
							shadow-camera-bottom={-3}
							shadow-camera-near={2}
							shadow-camera-far={20}
							shadow-bias={-0.0004}
							shadow-normalBias={0.02}
							shadow-radius={4}
						/>
						{footprint && (
							<Water
								footprint={footprint}
								level={level}
								bus={bus}
								reduceMotion={reduceMotion}
								y={WATER_Y}
								outer={WATER_OUTER}
							/>
						)}
						<FloatingRig bus={bus} reduceMotion={reduceMotion}>
							<IceBerg
								baseRotation={[0, (45 * Math.PI) / 180, (15 * Math.PI) / 180]}
								waterY={WATER_Y}
								level={level}
								onFootprint={setFootprint}
								onSurface={setBerg}
							/>
							<PudgyPenguin
								// Feet on the ice, where the camera saw the old floating
								// spot standing, so it can walk without looking airborne.
								position={[0.53, 2.27, -0.33]}
								bus={bus}
								reduceMotion={reduceMotion}
								ground={berg}
							/>
						</FloatingRig>
						{!reduceMotion && (
							<Sparkles
								count={40}
								scale={[10, 5, 8]}
								position={[0, 2.5, 0]}
								size={2.2}
								speed={0.25}
								opacity={0.7}
								color="#e6f3ff"
							/>
						)}
					</FitToSlot>
				</Suspense>
			</Canvas>
		</div>
	);
}
