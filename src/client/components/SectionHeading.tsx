import { motion } from "motion/react";
import { useScrollContainer } from "../lib/scroll";

export function SectionHeading({
	title,
	description,
	children,
}: {
	title: string;
	description: string;
	children?: React.ReactNode;
}) {
	const containerRef = useScrollContainer();
	return (
		<motion.div
			initial={{ opacity: 0, transform: "translateY(16px)" }}
			whileInView={{ opacity: 1, transform: "translateY(0px)" }}
			viewport={{ root: containerRef, once: true, amount: 0.6 }}
			transition={{ duration: 0.6, ease: [0.23, 1, 0.32, 1] }}
			className="mb-12 flex flex-col items-start gap-4 md:mb-16"
		>
			<h2 className="text-4xl font-bold tracking-tight md:text-5xl lg:text-6xl">
				{title}
			</h2>
			<p className="max-w-[52ch] text-lg text-pretty text-frost">
				{description}
			</p>
			{children && <div className="mt-2">{children}</div>}
		</motion.div>
	);
}
