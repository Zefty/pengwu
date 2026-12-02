import {
	IconBrandGithubFilled,
	IconBrandLinkedinFilled,
	IconMailFilled,
} from "@tabler/icons-react";
import { cn } from "../lib/utils";

export const SOCIALS = [
	{
		label: "GitHub",
		href: "https://github.com/Zefty",
		Icon: IconBrandGithubFilled,
	},
	{
		label: "LinkedIn",
		href: "https://www.linkedin.com/in/jwu153/",
		Icon: IconBrandLinkedinFilled,
	},
	{
		label: "Email",
		href: "mailto:jaime.wu011@gmail.com",
		Icon: IconMailFilled,
	},
] as const;

/** Round frosted icon buttons with a label tooltip on hover / focus. */
export function SocialLinks({
	className,
	size = "md",
}: {
	className?: string;
	size?: "md" | "lg";
}) {
	return (
		<ul className={cn("flex items-center gap-3", className)}>
			{SOCIALS.map(({ label, href, Icon }) => (
				<li key={label}>
					<a
						href={href}
						target={href.startsWith("mailto:") ? undefined : "_blank"}
						rel="noopener noreferrer"
						aria-label={label}
						className={cn(
							"glass pressable group relative grid place-items-center rounded-full text-frost transition-colors duration-200 hover:text-ice",
							size === "lg" ? "size-14" : "size-12",
						)}
					>
						<Icon
							className={cn(
								"transition-transform duration-200 ease-out-strong group-hover:-translate-y-0.5",
								size === "lg" ? "size-6" : "size-5",
							)}
						/>
						<span className="glass pointer-events-none absolute -top-10 left-1/2 -translate-x-1/2 translate-y-1 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-ice opacity-0 transition-[opacity,translate] duration-150 ease-out-strong group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100">
							{label}
						</span>
					</a>
				</li>
			))}
		</ul>
	);
}
