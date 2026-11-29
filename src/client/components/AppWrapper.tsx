import { useLocation } from "@tanstack/react-router";
import { MotionConfig } from "motion/react";
import { Activity, useRef } from "react";
import { ScrollContainerContext } from "../lib/scroll";
import { Footer } from "./Footer";
import { JourneyNav } from "./JourneyNav";
import { OceanBackground } from "./OceanBackground";
import { ThreeLoader } from "./three/ThreeLoader";
import { ScrollArea } from "./ui/scroll-area";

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
				</Activity>
				<ScrollArea className="h-dvh w-screen" ref={containerRef}>
					<div className="relative isolate">
						{children}
						<Footer />
					</div>
				</ScrollArea>
			</ScrollContainerContext>
		</MotionConfig>
	);
}
