import { useLocation } from "@tanstack/react-router";
import { MotionConfig } from "motion/react";
import { Activity, lazy, Suspense, useRef } from "react";
import { ScrollContainerContext } from "../lib/scroll";
import { Footer } from "./Footer";
import { JourneyNav } from "./JourneyNav";
import { JourneyTrail } from "./JourneyTrail";
import { OceanBackground } from "./OceanBackground";
import { SceneErrorBoundary } from "./three/SceneErrorBoundary";
import { ThreeLoader } from "./three/ThreeLoader";
import { ScrollArea } from "./ui/scroll-area";

const PengwuCanvas = lazy(() =>
	import("./three/PengwuCanvas").then((m) => ({ default: m.PengwuCanvas })),
);

export function AppWrapper({ children }: { children: React.ReactNode }) {
	const containerRef = useRef<HTMLDivElement | null>(null);
	const pathname = useLocation({
		select: (location) => location.pathname,
	});
	const isHomePage = pathname === "/";

	return (
		<MotionConfig reducedMotion="user">
			<ScrollContainerContext value={containerRef}>
				<OceanBackground className="-z-20" scrollRef={containerRef} />
				<Activity mode={isHomePage ? "visible" : "hidden"}>
					<ThreeLoader />
					<JourneyNav />
					<JourneyTrail />
				</Activity>
				<ScrollArea className="h-dvh w-screen" ref={containerRef}>
					<div className="relative isolate">
						<Activity mode={isHomePage ? "visible" : "hidden"}>
							<SceneErrorBoundary>
								<Suspense fallback={null}>
									<PengwuCanvas containerRef={containerRef} />
								</Suspense>
							</SceneErrorBoundary>
						</Activity>
						{children}
						<Footer />
					</div>
				</ScrollArea>
			</ScrollContainerContext>
		</MotionConfig>
	);
}
