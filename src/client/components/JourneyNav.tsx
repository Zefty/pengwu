import { IconDownload } from "@tabler/icons-react";
import { motion, useReducedMotion } from "motion/react";
import { useActiveSection } from "../hooks/useActiveSection";
import { useIntroDone } from "../lib/intro";
import { cn } from "../lib/utils";

export const SECTIONS = [
	{ id: "home", label: "Home" },
	{ id: "projects", label: "Projects" },
	{ id: "experience", label: "Experience" },
] as const;

const SECTION_IDS = SECTIONS.map((s) => s.id);

export function JourneyNav() {
	const active = useActiveSection(SECTION_IDS);
	const introDone = useIntroDone();
	const reduce = useReducedMotion();

	return (
		<motion.header
			initial={reduce ? false : { opacity: 0, transform: "translateY(-12px)" }}
			animate={
				introDone
					? { opacity: 1, transform: "translateY(0px)" }
					: { opacity: 0, transform: "translateY(-12px)" }
			}
			transition={{ duration: 0.5, ease: [0.23, 1, 0.32, 1], delay: 0.15 }}
			className="pointer-events-none fixed inset-x-0 top-0 z-30 flex justify-center px-4 pt-4"
		>
			<nav
				aria-label="Primary"
				className="glass pointer-events-auto flex h-14 items-center gap-1 rounded-full p-1.5 pr-1.5"
			>
				<a
					href="#home"
					aria-label="Jaime Wu, back to top"
					className="pressable flex items-center gap-2 rounded-full py-1 pr-3 pl-1"
				>
					<img
						src="/pengwu/sprite.png"
						alt=""
						width={36}
						height={36}
						className="size-9 rounded-full bg-white/10 object-cover p-0.5"
					/>
					<span className="hidden text-sm font-semibold tracking-tight sm:inline">
						Jaime Wu
					</span>
				</a>
				<span className="mx-1 hidden h-5 w-px bg-white/15 sm:block" />
				<ul className="flex items-center">
					{SECTIONS.map((section) => {
						const isActive = active === section.id;
						return (
							<li
								key={section.id}
								className={cn(section.id === "home" && "hidden md:block")}
							>
								<a
									href={`#${section.id}`}
									aria-current={isActive ? "true" : undefined}
									className={cn(
										"pressable relative flex h-10 items-center rounded-full px-3 text-sm font-medium transition-colors duration-200 sm:px-4",
										isActive ? "text-ice" : "text-frost hover:text-ice",
									)}
								>
									{isActive && (
										<motion.span
											layoutId="nav-active"
											className="absolute inset-0 rounded-full bg-white/10 shadow-[inset_0_1px_0_rgb(255_255_255/0.08)]"
											transition={
												reduce
													? { duration: 0 }
													: { type: "spring", duration: 0.45, bounce: 0.18 }
											}
										/>
									)}
									<span className="relative">{section.label}</span>
								</a>
							</li>
						);
					})}
				</ul>
				<a
					href="/Jaime_Wu_CV.pdf"
					download="Jaime_Wu_CV.pdf"
					className="pressable group ml-1 flex h-10 items-center gap-1.5 rounded-full bg-beak px-3 text-sm font-semibold text-primary-foreground transition-colors duration-200 hover:bg-beak-deep sm:px-4"
				>
					<IconDownload
						className="size-4 transition-transform duration-200 ease-out-strong group-hover:translate-y-0.5"
						stroke={2.5}
					/>
					<span className="hidden sm:inline">Resume</span>
					<span className="sr-only sm:hidden">Download resume</span>
				</a>
			</nav>
		</motion.header>
	);
}
