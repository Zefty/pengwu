import { createFileRoute } from "@tanstack/react-router";
import { motion, useReducedMotion, type Variants } from "motion/react";
import { DownloadResume } from "@/client/components/DownloadResume";
import { PenguinFootprint } from "@/client/components/icons/PenguinFootprint";
import { MagneticLink } from "@/client/components/MagneticLink";
import { ProjectsShowcase } from "@/client/components/ProjectsShowcase";
import { SectionHeading } from "@/client/components/SectionHeading";
import { SocialLinks } from "@/client/components/SocialLinks";
import Timeline from "@/client/components/Timeline";
import { useIntroDone } from "@/client/lib/intro";
import { penguinBus } from "@/client/lib/penguinBus";
import { scrollToSection, useScrollContainer } from "@/client/lib/scroll";

export const Route = createFileRoute("/")({ component: App });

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

	const waddle = (e: React.MouseEvent) => {
		e.preventDefault();
		penguinBus.emit({ type: "hop", say: "Follow me!" });
		setTimeout(
			() => scrollToSection(containerRef.current, "projects"),
			reduce ? 0 : 450,
		);
	};

	return (
		<section
			id="home"
			className="relative mx-auto flex min-h-[100dvh] w-full max-w-7xl flex-col justify-between px-6 pt-28 pb-24 md:px-16 lg:justify-center lg:pt-24"
		>
			<motion.div
				initial="hidden"
				animate={state}
				variants={heroContainer}
				className="max-w-xl lg:max-w-3xl"
			>
				<h1 className="text-[2.5rem] leading-[1.05] font-bold tracking-tight sm:text-5xl xl:text-[3.25rem] 2xl:text-6xl">
					<span className="block">
						<Words text="Hi, I'm" />
						<Words text="Jaime Wu." className="text-beak" />
					</span>
					<span className="block">
						<Words text="A fullstack software engineer." />
					</span>
				</h1>
				<motion.p
					variants={heroFade}
					className="mt-6 max-w-[38ch] text-lg text-pretty text-frost md:text-xl"
				>
					Waddling through code, one line at a time, in the world of TypeScript
					& .NET.
				</motion.p>
			</motion.div>

			<motion.div
				initial="hidden"
				animate={state}
				variants={heroContainer}
				className="flex flex-wrap items-center gap-x-6 gap-y-5 lg:mt-12"
			>
				<motion.div variants={heroFade}>
					<MagneticLink
						href="#projects"
						onClick={waddle}
						className="group flex h-14 items-center gap-3 rounded-full bg-beak pr-3 pl-7 text-lg font-semibold text-primary-foreground shadow-[0_10px_30px_-10px_oklch(0.87_0.15_88/0.6)] transition-colors duration-200 hover:bg-beak-deep active:scale-[0.97]"
					>
						Waddle this way
						<span className="grid size-9 place-items-center rounded-full bg-primary-foreground/10">
							<PenguinFootprint className="size-5 rotate-90 transition-transform duration-300 ease-out-strong group-hover:translate-x-0.5 group-hover:rotate-[100deg]" />
						</span>
					</MagneticLink>
				</motion.div>
				<motion.div variants={heroFade}>
					<SocialLinks />
				</motion.div>
			</motion.div>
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
