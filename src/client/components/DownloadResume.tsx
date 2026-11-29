import { IconDownload } from "@tabler/icons-react";

export function DownloadResume() {
	return (
		<a
			className="glass pressable group flex h-12 items-center gap-2.5 rounded-full pr-6 pl-2 font-semibold text-ice transition-colors duration-200 hover:text-beak"
			href="/Jaime_Wu_CV.pdf"
			download="Jaime_Wu_CV.pdf"
		>
			<span className="grid size-8 place-items-center overflow-hidden rounded-full bg-beak text-primary-foreground">
				<IconDownload
					className="size-4 transition-transform duration-300 ease-out-strong group-hover:translate-y-0.5"
					stroke={2.5}
				/>
			</span>
			Download resume
		</a>
	);
}
