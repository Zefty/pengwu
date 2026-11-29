import {
	type MotionValue,
	motion,
	useMotionTemplate,
	useMotionValue,
	useReducedMotion,
	useScroll,
	useSpring,
	useTransform,
} from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useActiveSection } from "../hooks/useActiveSection";
import { useIntroDone } from "../lib/intro";
import { scrollToSection, useScrollContainer } from "../lib/scroll";
import { cn } from "../lib/utils";
import { PenguinFootprint } from "./icons/PenguinFootprint";
import { SECTIONS } from "./JourneyNav";

const SECTION_IDS = SECTIONS.map((s) => s.id);
const FOOTPRINTS = Array.from({ length: 18 }, (_, i) => (i + 0.5) / 18);

/**
 * The penguin's journey through the page: a trail down the right edge where
 * a little penguin waddles along with your scroll, stamping footprints as it
 * goes. Section waypoints double as navigation.
 */
export function JourneyTrail() {
	const containerRef = useScrollContainer();
	const introDone = useIntroDone();
	const reduce = useReducedMotion() ?? false;
	const active = useActiveSection(SECTION_IDS);

	const { scrollY, scrollYProgress } = useScroll({ container: containerRef });
	const progress = useSpring(scrollYProgress, {
		stiffness: 140,
		damping: 26,
		mass: 0.4,
	});
	const shown = reduce ? scrollYProgress : progress;

	// Waddle side to side only while actually moving.
	const waddle = useTransform(scrollY, (v) =>
		reduce ? 0 : Math.sin(v / 36) * 10,
	);
	const bob = useTransform(scrollY, (v) =>
		reduce ? 0 : -Math.abs(Math.sin(v / 36)) * 3,
	);

	const waypoints = useWaypoints(containerRef);

	return (
		<motion.div
			initial={false}
			animate={{ opacity: introDone ? 1 : 0 }}
			transition={{ duration: 0.6, delay: 0.3 }}
			className="pointer-events-none fixed inset-0 z-20"
		>
			<VerticalTrail
				progress={shown}
				waddle={waddle}
				bob={bob}
				waypoints={waypoints}
				active={active}
				onJump={(id) => scrollToSection(containerRef.current, id)}
			/>
			<HorizontalTrail progress={shown} waddle={waddle} />
		</motion.div>
	);
}

type Waypoint = { id: string; label: string; at: number };

function useWaypoints(containerRef: React.RefObject<HTMLDivElement | null>) {
	const [waypoints, setWaypoints] = useState<Waypoint[]>(() =>
		SECTIONS.map((s, i) => ({ ...s, at: i / (SECTIONS.length - 1) })),
	);

	useEffect(() => {
		const root = containerRef.current;
		if (!root) return;
		const measure = () => {
			const max = root.scrollHeight - root.clientHeight;
			if (max <= 0) return;
			setWaypoints(
				SECTIONS.map((s) => {
					const el = document.getElementById(s.id);
					const top = s.id === "home" || !el ? 0 : el.offsetTop;
					return { ...s, at: Math.min(1, top / max) };
				}),
			);
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(root);
		if (root.firstElementChild) observer.observe(root.firstElementChild);
		return () => observer.disconnect();
	}, [containerRef]);

	return waypoints;
}

function VerticalTrail({
	progress,
	waddle,
	bob,
	waypoints,
	active,
	onJump,
}: {
	progress: MotionValue<number>;
	waddle: MotionValue<number>;
	bob: MotionValue<number>;
	waypoints: Waypoint[];
	active: string;
	onJump: (id: string) => void;
}) {
	const trackRef = useRef<HTMLDivElement>(null);
	const trackHeight = useMotionValue(0);

	useEffect(() => {
		const el = trackRef.current;
		if (!el) return;
		const observer = new ResizeObserver(() =>
			trackHeight.set(el.getBoundingClientRect().height),
		);
		observer.observe(el);
		return () => observer.disconnect();
	}, [trackHeight]);

	const y = useTransform(
		[progress, trackHeight] as MotionValue<number>[],
		([p, h]: number[]) => p * h,
	);
	const penguinTransform = useMotionTemplate`translate(-50%, -70%) translateY(${y}px) translateY(${bob}px) rotate(${waddle}deg)`;
	const fill = useTransform(progress, (p) => `scaleY(${p})`);

	return (
		<nav
			aria-label="Journey"
			className="absolute top-1/2 right-5 hidden h-[58vh] -translate-y-1/2 md:block xl:right-8"
		>
			<div ref={trackRef} className="relative h-full w-px">
				<div className="absolute inset-0 rounded-full bg-white/12" />
				<motion.div
					className="absolute inset-0 origin-top rounded-full bg-gradient-to-b from-beak/0 via-beak/50 to-beak"
					style={{ transform: fill }}
				/>

				{FOOTPRINTS.map((at, i) => (
					<Footprint key={at} at={at} progress={progress} left={i % 2 === 0} />
				))}

				{waypoints.map((wp) => (
					<button
						key={wp.id}
						type="button"
						onClick={() => onJump(wp.id)}
						aria-current={active === wp.id ? "true" : undefined}
						className="group pointer-events-auto absolute left-1/2 grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center"
						style={{ top: `${wp.at * 100}%` }}
					>
						<span
							className={cn(
								"size-2.5 rounded-full ring-4 ring-ink-950/60 transition-[background-color,scale] duration-200 ease-out-strong group-hover:scale-125",
								active === wp.id ? "bg-beak" : "bg-white/40",
							)}
						/>
						<span className="glass pointer-events-none absolute right-8 translate-x-1 rounded-full px-3 py-1 text-xs font-semibold whitespace-nowrap text-ice opacity-0 transition-[opacity,translate] duration-200 ease-out-strong group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100">
							{wp.label}
						</span>
					</button>
				))}

				<motion.img
					src="/pengwu/sprite.png"
					alt=""
					width={44}
					height={44}
					className="absolute top-0 left-1/2 size-11 max-w-none origin-bottom drop-shadow-[0_6px_8px_rgb(0_0_0/0.35)]"
					style={{ transform: penguinTransform }}
				/>
			</div>
		</nav>
	);
}

function Footprint({
	at,
	progress,
	left,
}: {
	at: number;
	progress: MotionValue<number>;
	left: boolean;
}) {
	const opacity = useTransform(progress, [at - 0.015, at], [0, 0.7]);
	const scale = useTransform(progress, [at - 0.015, at], [0.6, 1]);
	const transform = useMotionTemplate`translate(${left ? -130 : 30}%, -50%) rotate(180deg) scale(${scale})`;
	return (
		<motion.span
			className="absolute left-1/2 text-beak"
			style={{ top: `${at * 100}%`, opacity, transform }}
		>
			<PenguinFootprint className="size-3" />
		</motion.span>
	);
}

/** Mobile: the same journey as a slim bar along the bottom edge. */
function HorizontalTrail({
	progress,
	waddle,
}: {
	progress: MotionValue<number>;
	waddle: MotionValue<number>;
}) {
	const trackRef = useRef<HTMLDivElement>(null);
	const trackWidth = useMotionValue(0);

	useEffect(() => {
		const el = trackRef.current;
		if (!el) return;
		const observer = new ResizeObserver(() =>
			trackWidth.set(el.getBoundingClientRect().width),
		);
		observer.observe(el);
		return () => observer.disconnect();
	}, [trackWidth]);

	const x = useTransform(
		[progress, trackWidth] as MotionValue<number>[],
		([p, w]: number[]) => p * w,
	);
	const penguinTransform = useMotionTemplate`translate(-50%, -88%) translateX(${x}px) rotate(${waddle}deg)`;
	const fill = useTransform(progress, (p) => `scaleX(${p})`);

	return (
		<div
			className="absolute inset-x-6 bottom-5 md:hidden"
			style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
		>
			<div ref={trackRef} className="relative h-0.5 w-full">
				<div className="absolute inset-0 rounded-full bg-white/15" />
				<motion.div
					className="absolute inset-0 origin-left rounded-full bg-beak"
					style={{ transform: fill }}
				/>
				<motion.img
					src="/pengwu/sprite.png"
					alt=""
					width={32}
					height={32}
					className="absolute top-0 left-0 size-8 max-w-none origin-bottom drop-shadow-[0_4px_6px_rgb(0_0_0/0.35)]"
					style={{ transform: penguinTransform }}
				/>
			</div>
		</div>
	);
}
