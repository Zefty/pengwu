import { IconArrowUpRight, IconBrandGithubFilled } from "@tabler/icons-react";
import { motion } from "motion/react";
import { useScrollContainer } from "../lib/scroll";
import { cn } from "../lib/utils";

type Project = {
	title: string;
	description: string;
	technologies: string[];
	link: string;
	source?: string;
	img: string;
	fit?: "cover" | "contain";
	span: string;
};

const projects: Project[] = [
	{
		title: "marketfy",
		description:
			"Find local markets open for stall bookings. Vendors keep one profile for every market, and organisers run their market days from one workspace.",
		technologies: [
			"TanStack Start",
			"TypeScript",
			"shadcn/ui",
			"Tailwind CSS",
			"Better Auth",
			"Drizzle",
			"Postgres",
		],
		link: "https://marketfy.app/",
		img: "/marketfy.jpg",
		span: "md:col-span-7",
	},
	{
		title: "gexpense",
		description:
			"Scan receipts into your own Google Sheets and Drive. It reads the supplier, date and amount for you, then files the original next to its row.",
		technologies: [
			"TanStack Start",
			"Expo",
			"TypeScript",
			"Google APIs",
			"Better Auth",
			"Drizzle",
			"Postgres",
		],
		link: "https://gexpense.app/",
		img: "/gexpense.jpg",
		span: "md:col-span-5",
	},
	{
		title: "capypulse",
		description:
			"A blood pressure diary for iPhone and the web. Snap your monitor to log a reading, get reminders, and keep a report ready for your doctor.",
		technologies: [
			"TanStack Start",
			"Expo",
			"TypeScript",
			"Better Auth",
			"Drizzle",
			"Postgres",
			"Cloudflare Workers",
		],
		link: "https://capypulse.app/",
		img: "/capypulse.jpg",
		span: "md:col-span-5",
	},
	{
		title: "gettinghired",
		description:
			"An inbox-powered job application tracker for helping you get hired!",
		technologies: [
			"Next.js",
			"TypeScript",
			"shadcn/ui",
			"Tailwind CSS",
			"Drizzle",
			"tRPC",
			"Postgres",
		],
		link: "https://gettinghired.app/",
		img: "/gettinghired.png",
		span: "md:col-span-7",
	},
	{
		title: "pengwu",
		description: "My personal portfolio website, the one you're looking at!",
		technologies: ["TanStack Start", "Three.js", "shadcn/ui", "Tailwind CSS"],
		link: "https://pengwu.vercel.app/",
		source: "https://github.com/Zefty/pengwu",
		img: "/pengwu.jpg",
		span: "md:col-span-7",
	},
	{
		title: "dev-notes",
		description:
			"Take quick, powerful dev notes right from your VS Code sidebar.",
		technologies: ["TypeScript"],
		link: "https://github.com/Zefty/dev-notes",
		img: "/devnotes.svg",
		fit: "contain",
		span: "md:col-span-5",
	},
];

export function ProjectsShowcase() {
	return (
		<div className="grid grid-cols-1 gap-5 md:grid-cols-12">
			{projects.map((project, i) => (
				<ProjectCard key={project.title} project={project} index={i} />
			))}
		</div>
	);
}

function ProjectCard({ project, index }: { project: Project; index: number }) {
	const containerRef = useScrollContainer();
	const isGithubOnly = project.link.startsWith("https://github.com/");

	return (
		<motion.article
			initial={{ opacity: 0, transform: "translateY(24px)" }}
			whileInView={{ opacity: 1, transform: "translateY(0px)" }}
			viewport={{ root: containerRef, once: true, amount: 0.25 }}
			transition={{
				duration: 0.6,
				delay: (index % 2) * 0.08,
				ease: [0.23, 1, 0.32, 1],
			}}
			onPointerMove={(e) => {
				const rect = e.currentTarget.getBoundingClientRect();
				e.currentTarget.style.setProperty("--x", `${e.clientX - rect.left}px`);
				e.currentTarget.style.setProperty("--y", `${e.clientY - rect.top}px`);
			}}
			className={cn(
				"glass group relative flex flex-col rounded-[1.75rem] p-2",
				project.span,
			)}
		>
			{/* Cursor spotlight */}
			<div
				aria-hidden
				className="pointer-events-none absolute inset-0 rounded-[inherit] opacity-0 transition-opacity duration-300 group-hover:opacity-100"
				style={{
					background:
						"radial-gradient(420px circle at var(--x) var(--y), oklch(0.87 0.15 88 / 0.1), transparent 45%)",
				}}
			/>

			<div
				className={cn(
					"relative aspect-[16/10] overflow-hidden rounded-[1.25rem] ring-1 ring-white/10",
					project.fit === "contain"
						? "grid place-items-center bg-[radial-gradient(circle_at_30%_20%,oklch(0.36_0.07_262),oklch(0.2_0.04_266)_70%)]"
						: "bg-ink-900",
				)}
			>
				<img
					src={project.img}
					alt={`Screenshot of ${project.title}`}
					loading="lazy"
					decoding="async"
					className={cn(
						"transition-transform duration-700 ease-out-strong group-hover:scale-[1.03]",
						project.fit === "contain"
							? "size-2/5 object-contain opacity-80"
							: "size-full object-cover object-top-left",
					)}
				/>
			</div>

			<div className="flex flex-1 flex-col gap-3 p-4 pt-5 md:p-6">
				<div className="flex items-start justify-between gap-4">
					<h3 className="text-2xl font-bold tracking-tight">
						<a
							href={project.link}
							target="_blank"
							rel="noopener noreferrer"
							className="outline-none after:absolute after:inset-0 after:rounded-[1.75rem] focus-visible:after:outline-2 focus-visible:after:outline-beak"
						>
							{project.title}
						</a>
					</h3>
					<div className="relative z-10 flex items-center gap-2">
						{project.source && (
							<a
								href={project.source}
								target="_blank"
								rel="noopener noreferrer"
								aria-label={`${project.title} source code`}
								className="pressable grid size-10 place-items-center rounded-full bg-white/6 text-frost ring-1 ring-white/10 transition-colors duration-200 hover:text-ice"
							>
								<IconBrandGithubFilled className="size-5" />
							</a>
						)}
						<span
							aria-hidden
							className="grid size-10 place-items-center rounded-full bg-white/6 text-frost ring-1 ring-white/10 transition-colors duration-200 group-hover:bg-beak group-hover:text-primary-foreground"
						>
							{isGithubOnly ? (
								<IconBrandGithubFilled className="size-5" />
							) : (
								<IconArrowUpRight
									className="size-5 transition-transform duration-300 ease-out-strong group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
									stroke={2.25}
								/>
							)}
						</span>
					</div>
				</div>
				<p className="max-w-[48ch] text-pretty text-frost">
					{project.description}
				</p>
				<ul className="mt-auto flex flex-wrap gap-2 pt-3">
					{project.technologies.map((tech) => (
						<li
							key={tech}
							className="rounded-full bg-white/6 px-3 py-1 text-sm font-medium text-frost ring-1 ring-white/10"
						>
							{tech}
						</li>
					))}
				</ul>
			</div>
		</motion.article>
	);
}
