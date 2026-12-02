import { IconBuilding, IconCalendar } from "@tabler/icons-react";
import {
	motion,
	useMotionTemplate,
	useReducedMotion,
	useScroll,
	useSpring,
	type Variants,
} from "motion/react";
import { useRef } from "react";
import { useScrollContainer } from "../lib/scroll";
import { PenguinFootprint } from "./icons/PenguinFootprint";

const experiences = [
	{
		title: "Software Engineer II",
		company: "Microsoft",
		period: "2026 - Present",
		description: `I work on Azure Container Registry, the managed service for storing and building container images and OCI artifacts on Azure.`,
		technologies: ["Go", ".NET/C#", "Docker", "Kubernetes", "Azure"],
	},
	{
		title: "Software Engineer",
		company: "Kiwibank",
		period: "2024 - 2026",
		description: `In the Developer Experience Hub, I primarily worked on:
		- Scaling adoption of our internal developer portal (Backstage) to 1,000+ engineers.
		- Internal tools such as streamlining CI/CD pipelines, automations, and infrastructure for deployment efficiency.`,
		technologies: [
			"React",
			"Node.js",
			"TypeScript",
			".NET/C#",
			"Bash",
			"Postgres",
			"Docker",
			"Kubernetes",
			"AWS",
		],
	},
	{
		title: "Analyst Developer",
		company: "FNZ",
		period: "2023 - 2024",
		description: `FNZ is a global provider of end-to-end wealth management platforms.
		I worked as a full-stack developer across multiple client projects, building responsive web interfaces and highly performant APIs for various financial platforms.`,
		technologies: [
			".NET/C#",
			"VB.NET",
			"T-SQL",
			"ASP.NET Web Forms",
			"API Development",
		],
	},
	{
		title: "Data Engineer",
		company: "Quantiful",
		period: "2021 - 2022",
		description: `Quantiful is a SaaS company specialising in AI-powered demand planning software. In my role, I focused on:
		- Developing data engineering and machine learning pipelines across multiple projects.
		- Saving data scientists 8+ hours per week on manual processes and triggers.`,
		technologies: ["Python", "AWS", "IaC", "SQL"],
	},
];

/** Turns the "- bullet" lines in a description into paragraphs and lists. */
function parseDescription(text: string) {
	const lines = text
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);
	const blocks: Array<
		{ type: "p"; text: string } | { type: "ul"; items: string[] }
	> = [];
	for (const line of lines) {
		if (line.startsWith("- ")) {
			const last = blocks.at(-1);
			if (last?.type === "ul") last.items.push(line.slice(2));
			else blocks.push({ type: "ul", items: [line.slice(2)] });
		} else {
			const last = blocks.at(-1);
			if (last?.type === "p") last.text += ` ${line}`;
			else blocks.push({ type: "p", text: line });
		}
	}
	return blocks;
}

const EASE_OUT = [0.23, 1, 0.32, 1] as const;

const itemVariants: Variants = {
	hidden: { opacity: 0, transform: "translateY(24px)" },
	visible: {
		opacity: 1,
		transform: "translateY(0px)",
		transition: { duration: 0.6, ease: EASE_OUT },
	},
};

const markerVariants: Variants = {
	hidden: {
		backgroundColor: "oklch(0.24 0.04 264)",
		color: "oklch(0.8 0.03 250)",
		transform: "scale(0.85)",
	},
	visible: {
		backgroundColor: "oklch(0.87 0.15 88)",
		color: "oklch(0.22 0.05 262)",
		transform: "scale(1)",
		transition: { type: "spring", duration: 0.5, bounce: 0.35, delay: 0.15 },
	},
};

export default function Timeline() {
	const containerRef = useScrollContainer();
	const listRef = useRef<HTMLDivElement>(null);
	const reduce = useReducedMotion();
	const { scrollYProgress } = useScroll({
		container: containerRef,
		target: listRef,
		offset: ["start 70%", "end 60%"],
	});
	const progress = useSpring(scrollYProgress, { stiffness: 120, damping: 28 });
	const fill = useMotionTemplate`scaleY(${reduce ? scrollYProgress : progress})`;

	return (
		<div ref={listRef} className="relative">
			{/* Trail line, fills as you scroll through the roles */}
			<div
				aria-hidden
				className="absolute top-5 bottom-5 left-5 w-px -translate-x-1/2 bg-white/12 md:left-6"
			/>
			<motion.div
				aria-hidden
				className="absolute top-5 bottom-5 left-5 w-px -translate-x-1/2 origin-top bg-beak md:left-6"
				style={{ transform: fill }}
			/>

			<ol className="relative grid gap-8 md:gap-12">
				{experiences.map((exp) => (
					<motion.li
						key={exp.company}
						initial="hidden"
						whileInView="visible"
						viewport={{ root: containerRef, once: true, amount: 0.35 }}
						className="relative grid grid-cols-[2.5rem_1fr] gap-4 md:grid-cols-[3rem_1fr] md:gap-8"
					>
						<motion.span
							variants={markerVariants}
							aria-hidden
							className="relative z-10 mt-6 grid size-10 place-items-center rounded-full ring-4 ring-ink-950/70 md:size-12"
						>
							<PenguinFootprint className="size-5 -rotate-90 md:size-6" />
						</motion.span>

						<motion.article
							variants={itemVariants}
							className="glass rounded-[1.75rem] p-6 md:p-8"
						>
							<header className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
								<div>
									<h3 className="text-2xl font-semibold tracking-tight md:text-3xl">
										{exp.title}
									</h3>
									<p className="mt-1.5 flex items-center gap-2 text-lg font-medium text-beak">
										<IconBuilding className="size-4.5" stroke={2} />
										{exp.company}
									</p>
								</div>
								<span className="flex w-fit items-center gap-2 rounded-full bg-white/6 px-3 py-1.5 text-sm font-medium text-frost tabular-nums ring-1 ring-white/10">
									<IconCalendar className="size-4" stroke={2} />
									{exp.period}
								</span>
							</header>

							<div className="mt-5 flex max-w-[68ch] flex-col gap-3 text-pretty text-frost md:text-lg">
								{parseDescription(exp.description).map((block) =>
									block.type === "p" ? (
										<p key={block.text}>{block.text}</p>
									) : (
										<ul key={block.items[0]} className="flex flex-col gap-2">
											{block.items.map((item) => (
												<li key={item} className="flex gap-3">
													<span
														aria-hidden
														className="mt-2.5 size-1.5 shrink-0 rounded-full bg-beak/80"
													/>
													{item}
												</li>
											))}
										</ul>
									),
								)}
							</div>

							<ul className="mt-6 flex flex-wrap gap-2">
								{exp.technologies.map((tech) => (
									<li
										key={tech}
										className="rounded-full bg-white/6 px-3 py-1 text-sm font-medium text-frost ring-1 ring-white/10"
									>
										{tech}
									</li>
								))}
							</ul>
						</motion.article>
					</motion.li>
				))}
			</ol>
		</div>
	);
}
