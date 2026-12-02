import { useProgress } from "@react-three/drei";
import { useEffect, useState } from "react";
import { markIntroDone, useIntroDone } from "../../lib/intro";
import { cn } from "../../lib/utils";
import { PenguinFootprint } from "../icons/PenguinFootprint";

const STEPS = [0, 1, 2, 3];

export function ThreeLoader({
	minDuration = 900,
	maxDuration = 10000,
}: {
	minDuration?: number;
	maxDuration?: number;
}) {
	const { progress, active } = useProgress();
	const introDone = useIntroDone();
	const [minTimePassed, setMinTimePassed] = useState(false);
	const [timedOut, setTimedOut] = useState(false);
	const [gone, setGone] = useState(false);

	useEffect(() => {
		const min = setTimeout(() => setMinTimePassed(true), minDuration);
		// Never trap a visitor behind the loader on a slow network.
		const max = setTimeout(() => setTimedOut(true), maxDuration);
		return () => {
			clearTimeout(min);
			clearTimeout(max);
		};
	}, [minDuration, maxDuration]);

	// introDone can also be flipped by the scene's error fallback.
	const done =
		(progress >= 100 && !active && minTimePassed) || timedOut || introDone;

	useEffect(() => {
		if (!done) return;
		markIntroDone();
		const t = setTimeout(() => setGone(true), 700);
		return () => clearTimeout(t);
	}, [done]);

	if (gone) return null;

	return (
		<div
			role="status"
			aria-live="polite"
			aria-label={done ? "Loaded" : `Loading ${Math.round(progress)}%`}
			className={cn(
				"fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-ink-950 transition-[opacity,filter] duration-600 ease-out-strong",
				done ? "pointer-events-none opacity-0 blur-sm" : "opacity-100",
			)}
		>
			<img
				src="/pengwu/sprite.png"
				alt=""
				width={96}
				height={96}
				className="animate-bob size-24 drop-shadow-[0_12px_18px_rgb(0_0_0/0.35)]"
			/>
			<div className="flex items-end gap-3" aria-hidden>
				{STEPS.map((i) => (
					<PenguinFootprint
						key={i}
						className={cn(
							"animate-stamp size-5 text-beak",
							i % 2 ? "-translate-y-2 rotate-[20deg]" : "rotate-[-20deg]",
						)}
						style={{ animationDelay: `${i * 160}ms` }}
					/>
				))}
			</div>
			<div className="flex w-44 flex-col items-center gap-2">
				<div className="h-1 w-full overflow-hidden rounded-full bg-white/10">
					<div
						className="h-full origin-left rounded-full bg-beak transition-transform duration-300 ease-out-strong"
						style={{ transform: `scaleX(${progress / 100})` }}
					/>
				</div>
				<span className="text-sm font-medium text-frost tabular-nums">
					Waddling in… {Math.round(progress)}%
				</span>
			</div>
		</div>
	);
}
