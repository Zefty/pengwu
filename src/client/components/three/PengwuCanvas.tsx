import { Environment, Sparkles } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import { useInView, useReducedMotion } from "motion/react";
import { Suspense, useRef, useState } from "react";
import { IceBerg, PudgyPenguin, Ripples } from "./Assets";
import { createFloatBus, FitToSlot, FloatingRig, ParallaxGroup } from "./Utils";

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
	const reduceMotion = useReducedMotion() ?? false;
	// Stop rendering entirely once the hero is scrolled out of view.
	const inView = useInView(wrapperRef, { root: containerRef, margin: "0px" });

	return (
		<div ref={wrapperRef} className="absolute inset-0 -z-10" aria-hidden>
			<Canvas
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
					<Environment preset="sunset" />
					<directionalLight
						position={[-6, 3, -4]}
						intensity={1.4}
						color="#9fe8ff"
					/>
					<FitToSlot slotId={slotId}>
						<ParallaxGroup scrollRef={containerRef}>
							<Ripples bus={bus} reduceMotion={reduceMotion} />
							<FloatingRig bus={bus} reduceMotion={reduceMotion}>
								<IceBerg
									baseRotation={[0, (45 * Math.PI) / 180, (15 * Math.PI) / 180]}
								/>
								<PudgyPenguin
									position={[0.5, 2.5, 0.5]}
									bus={bus}
									reduceMotion={reduceMotion}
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
						</ParallaxGroup>
					</FitToSlot>
				</Suspense>
			</Canvas>
		</div>
	);
}
