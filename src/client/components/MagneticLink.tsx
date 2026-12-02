import {
	motion,
	useMotionTemplate,
	useMotionValue,
	useReducedMotion,
	useSpring,
} from "motion/react";
import type { ComponentProps } from "react";

const SPRING = { stiffness: 220, damping: 18, mass: 0.6 };

/**
 * A link that leans toward the cursor (fine pointers only) and springs back
 * when released. Decorative, so it never moves on touch or reduced motion.
 */
export function MagneticLink({
	strength = 0.25,
	style,
	...props
}: ComponentProps<typeof motion.a> & { strength?: number }) {
	const reduce = useReducedMotion();
	const x = useMotionValue(0);
	const y = useMotionValue(0);
	const sx = useSpring(x, SPRING);
	const sy = useSpring(y, SPRING);
	const transform = useMotionTemplate`translate3d(${sx}px, ${sy}px, 0)`;

	return (
		<motion.a
			{...props}
			style={{ ...style, transform }}
			onPointerMove={(e) => {
				props.onPointerMove?.(e);
				if (reduce || e.pointerType !== "mouse") return;
				const rect = e.currentTarget.getBoundingClientRect();
				x.set((e.clientX - rect.left - rect.width / 2) * strength);
				y.set((e.clientY - rect.top - rect.height / 2) * strength);
			}}
			onPointerLeave={(e) => {
				props.onPointerLeave?.(e);
				x.set(0);
				y.set(0);
			}}
		/>
	);
}
