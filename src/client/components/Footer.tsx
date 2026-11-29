import { IconArrowUp, IconMail } from "@tabler/icons-react";
import { penguinBus } from "../lib/penguinBus";
import { scrollToSection, useScrollContainer } from "../lib/scroll";
import { SocialLinks } from "./SocialLinks";

const SITE_LINKS = [
	{ label: "Home", id: "home" },
	{ label: "Projects", id: "projects" },
	{ label: "Experience", id: "experience" },
];

export function Footer() {
	const containerRef = useScrollContainer();

	const backToIceberg = () => {
		scrollToSection(containerRef.current, "home");
		setTimeout(
			() => penguinBus.emit({ type: "hop", say: "Welcome back!" }),
			650,
		);
	};

	return (
		<footer className="relative mx-auto w-full max-w-7xl px-6 pt-24 pb-20 md:px-16 md:pb-12">
			<div className="glass relative overflow-hidden rounded-[2rem] p-8 md:p-14">
				<div className="pointer-events-none absolute -top-32 -right-24 size-80 rounded-full bg-beak/10 blur-3xl" />
				<div className="relative grid gap-12 md:grid-cols-[1.4fr_1fr] md:items-end">
					<div className="flex flex-col items-start gap-6">
						<img
							src="/pengwu/sprite.png"
							alt=""
							width={72}
							height={72}
							className="size-18 origin-bottom transition-transform duration-300 ease-out-strong hover:-rotate-6"
						/>
						<h2 className="text-4xl leading-[1.05] font-bold tracking-tight text-balance md:text-6xl">
							Thanks for waddling by.
						</h2>
						<p className="max-w-[44ch] text-lg text-frost">
							Have a role, a project or a question? My inbox is always open.
						</p>
						<a
							href="mailto:jaime.wu011@gmail.com"
							className="pressable group flex h-12 items-center gap-2 rounded-full bg-beak px-6 font-semibold text-primary-foreground transition-colors duration-200 hover:bg-beak-deep"
						>
							<IconMail className="size-5" stroke={2.25} />
							Get in touch
						</a>
					</div>

					<div className="flex flex-col gap-8 md:items-end">
						<SocialLinks />
						<ul className="flex flex-wrap gap-x-6 gap-y-2 text-frost md:justify-end">
							{SITE_LINKS.map((link) => (
								<li key={link.id}>
									<a
										href={`#${link.id}`}
										className="transition-colors duration-200 hover:text-ice"
									>
										{link.label}
									</a>
								</li>
							))}
							<li>
								<a
									href="https://github.com/Zefty/pengwu"
									target="_blank"
									rel="noopener noreferrer"
									className="transition-colors duration-200 hover:text-ice"
								>
									Source code
								</a>
							</li>
						</ul>
					</div>
				</div>
			</div>

			<div className="mt-8 flex flex-wrap items-center justify-between gap-4 px-2 text-sm text-frost">
				<span>
					© {new Date().getFullYear()} Jaime Wu. Built with TanStack Start and
					Three.js.
				</span>
				<button
					type="button"
					onClick={backToIceberg}
					className="pressable group flex items-center gap-2 rounded-full px-3 py-2 font-medium transition-colors duration-200 hover:text-ice"
				>
					Back to the iceberg
					<IconArrowUp
						className="size-4 transition-transform duration-200 ease-out-strong group-hover:-translate-y-0.5"
						stroke={2.5}
					/>
				</button>
			</div>
		</footer>
	);
}
