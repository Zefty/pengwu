import { createFileRoute } from "@tanstack/react-router";
import { motion, useReducedMotion, type Variants } from "motion/react";
import { lazy, Suspense, useCallback, useState } from "react";
import { DownloadResume } from "@/client/components/DownloadResume";
import { PenguinFootprint } from "@/client/components/icons/PenguinFootprint";
import { MagneticLink } from "@/client/components/MagneticLink";
import { ProjectsShowcase } from "@/client/components/ProjectsShowcase";
import { SectionHeading } from "@/client/components/SectionHeading";
import { SocialLinks } from "@/client/components/SocialLinks";
import Timeline from "@/client/components/Timeline";
import { SceneErrorBoundary } from "@/client/components/three/SceneErrorBoundary";
import { setHorizonElement } from "@/client/lib/horizon";
import { useIntroDone } from "@/client/lib/intro";
import { penguinBus } from "@/client/lib/penguinBus";
import { scrollToSection, useScrollContainer } from "@/client/lib/scroll";

export const Route = createFileRoute("/")({ component: App });

const PengwuCanvas = lazy(() =>
	import("@/client/components/three/PengwuCanvas").then((m) => ({
		default: m.PengwuCanvas,
	})),
);

const SCENE_SLOT_ID = "hero-scene";

function App() {
	return (
		<main>
			<HomeSection />
			<ProjectsSection />
			<ExperienceSection />
		</main>
	);
}

const EASE_OUT = [0.23, 1, 0.32, 1] as const;

const heroContainer: Variants = {
	hidden: {},
	visible: { transition: { staggerChildren: 0.055, delayChildren: 0.1 } },
};

const heroWord: Variants = {
	hidden: { opacity: 0, filter: "blur(8px)", transform: "translateY(14px)" },
	visible: {
		opacity: 1,
		filter: "blur(0px)",
		transform: "translateY(0px)",
		transition: { duration: 0.7, ease: EASE_OUT },
	},
};

const heroFade: Variants = {
	hidden: { opacity: 0, transform: "translateY(10px)" },
	visible: {
		opacity: 1,
		transform: "translateY(0px)",
		transition: { duration: 0.6, ease: EASE_OUT },
	},
};

function Words({ text, className }: { text: string; className?: string }) {
	return text.split(" ").map((word, i) => (
		<motion.span
			// biome-ignore lint/suspicious/noArrayIndexKey: static copy, words can repeat
			key={`${word}-${i}`}
			variants={heroWord}
			className={`inline-block ${className ?? ""}`}
		>
			{word}&nbsp;
		</motion.span>
	));
}

function HomeSection() {
	const introDone = useIntroDone();
	const reduce = useReducedMotion();
	const containerRef = useScrollContainer();
	const state = introDone || reduce ? "visible" : "hidden";
	const [sceneFailed, setSceneFailed] = useState(false);
	// The background's horizon follows this slot (and the iceberg in it).
	const horizonRef = useCallback((el: HTMLDivElement | null) => {
		setHorizonElement(el);
		return () => setHorizonElement(null);
	}, []);

	const waddle = (e: React.MouseEvent) => {
		e.preventDefault();
		penguinBus.emit({ type: "hop", say: "Follow me!" });
		setTimeout(
			() => scrollToSection(containerRef.current, "projects"),
			reduce ? 0 : 450,
		);
	};

	return (
		<section id="home" className="relative isolate">
			<SceneErrorBoundary onError={() => setSceneFailed(true)}>
				<Suspense fallback={null}>
					<PengwuCanvas containerRef={containerRef} slotId={SCENE_SLOT_ID} />
				</Suspense>
			</SceneErrorBoundary>

			{/*
			 * Phones: copy, then the iceberg, then the buttons.
			 * Tablet and up: copy + buttons on the left, iceberg on the right.
			 * The 3D scene fits itself into #hero-scene, so it never overlaps the copy.
			 */}
			<div className="mx-auto grid min-h-[100dvh] w-full max-w-7xl grid-cols-1 content-center gap-y-6 px-6 pt-24 pb-10 wide:grid-cols-2 wide:grid-rows-[auto_auto] wide:gap-x-8 wide:gap-y-10 md:px-12 lg:px-16">
				<motion.div
					initial="hidden"
					animate={state}
					variants={heroContainer}
					className="wide:self-end"
				>
					<h1 className="text-[2.25rem] leading-[1.05] font-bold tracking-tight sm:text-5xl wide:max-lg:text-[2.5rem] lg:text-5xl xl:text-[3.75rem]">
						<span className="block">
							<Words text="Hi, I'm" />
							<Words text="Jaime Wu." className="text-beak" />
						</span>
						<span className="block text-balance">
							<Words text="A fullstack software engineer." />
						</span>
					</h1>
					<motion.p
						variants={heroFade}
						className="mt-5 max-w-[36ch] text-base text-pretty text-frost sm:text-lg wide:mt-6 xl:text-xl"
					>
						Waddling through code, one line at a time, in the world of
						TypeScript & .NET.
					</motion.p>
				</motion.div>

				<div
					id={SCENE_SLOT_ID}
					ref={horizonRef}
					aria-hidden
					className="relative grid h-[34svh] min-h-52 place-items-center sm:h-[40svh] wide:col-start-2 wide:row-span-2 wide:row-start-1 wide:h-[min(66svh,600px)] wide:self-center"
				>
					{sceneFailed && (
						<img
							src="/pengwu/sprite.png"
							alt=""
							width={256}
							height={256}
							className="animate-bob h-3/4 w-auto max-w-full drop-shadow-[0_24px_30px_rgb(0_0_0/0.4)]"
						/>
					)}
				</div>

				<motion.div
					initial="hidden"
					animate={state}
					variants={heroContainer}
					className="flex flex-wrap items-center gap-x-4 gap-y-4 sm:gap-x-6 wide:self-start"
				>
					<motion.div variants={heroFade}>
						<MagneticLink
							href="#projects"
							onClick={waddle}
							className="group flex h-12 items-center gap-3 rounded-full bg-beak pr-2 pl-6 text-base font-semibold text-primary-foreground shadow-[0_10px_30px_-10px_oklch(0.87_0.15_88/0.6)] transition-colors duration-200 hover:bg-beak-deep active:scale-[0.97] sm:h-14 sm:pr-3 sm:pl-7 sm:text-lg"
						>
							Waddle this way
							<span className="grid size-8 place-items-center rounded-full bg-primary-foreground/10 sm:size-9">
								<PenguinFootprint className="size-5 rotate-90 transition-transform duration-300 ease-out-strong group-hover:translate-x-0.5 group-hover:rotate-[100deg]" />
							</span>
						</MagneticLink>
					</motion.div>
					<motion.div variants={heroFade}>
						<SocialLinks />
					</motion.div>
				</motion.div>
			</div>
		</section>
	);
}

function ProjectsSection() {
	return (
		<section
			id="projects"
			className="relative mx-auto w-full max-w-7xl px-6 pt-28 pb-12 md:px-16"
		>
			<SectionHeading
				title="Projects"
				description="Things I've designed, built and shipped, from tools I use every day to this very iceberg."
			/>
			<ProjectsShowcase />
		</section>
	);
}

function ExperienceSection() {
	return (
		<section
			id="experience"
			className="relative mx-auto w-full max-w-7xl px-6 pt-28 pb-12 md:px-16"
		>
			<SectionHeading
				title="Experience"
				description="Where I've been building: developer platforms, wealth management systems and data pipelines."
			>
				<DownloadResume />
			</SectionHeading>
			<Timeline />
		</section>
	);
}
