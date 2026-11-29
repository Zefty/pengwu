import { useEffect, useRef } from "react";
import { cn } from "../lib/utils";

type Star = { x: number; y: number; r: number; phase: number; speed: number };
type Bubble = { x: number; y: number; r: number; speed: number; drift: number };

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const easeInOut = (t: number) =>
	t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;

/** Mix two [r,g,b] colours and return an rgb() string. */
function mix(a: number[], b: number[], t: number, alpha = 1) {
	const r = Math.round(lerp(a[0], b[0], t));
	const g = Math.round(lerp(a[1], b[1], t));
	const bl = Math.round(lerp(a[2], b[2], t));
	return `rgba(${r},${g},${bl},${alpha})`;
}

const SKY_TOP = [14, 19, 46];
const SKY_HORIZON = [44, 55, 98];
const SEA_SURFACE = [58, 72, 122];
const SEA_SURFACE_DEEP = [30, 40, 82];
const SEA_FLOOR = [10, 13, 34];

/**
 * Full-viewport canvas behind the whole site. The penguin's journey: at the
 * top of the page you're looking at the night sky over the sea; as you scroll
 * the waterline rises until you're swimming underwater with the penguin.
 */
export function OceanBackground({
	className,
	scrollRef,
}: {
	className?: string;
	scrollRef?: React.RefObject<HTMLDivElement | null>;
}) {
	const canvasRef = useRef<HTMLCanvasElement>(null);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;

		const reduceMotion = window.matchMedia(
			"(prefers-reduced-motion: reduce)",
		).matches;

		let width = 0;
		let height = 0;
		let stars: Star[] = [];
		let bubbles: Bubble[] = [];
		let raf = 0;
		let time = 0;
		let last = performance.now();
		let dive = 0;

		const seed = (n: number) => {
			const x = Math.sin(n * 12.9898) * 43758.5453;
			return x - Math.floor(x);
		};

		const resize = () => {
			const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
			width = window.innerWidth;
			height = window.innerHeight;
			canvas.width = Math.round(width * dpr);
			canvas.height = Math.round(height * dpr);
			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

			const starCount = Math.round((width * height) / 9000);
			stars = Array.from({ length: starCount }, (_, i) => ({
				x: seed(i + 1) * width,
				y: seed(i + 101) ** 1.6 * height * 0.62,
				r: seed(i + 201) * 1.1 + 0.3,
				phase: seed(i + 301) * Math.PI * 2,
				speed: seed(i + 401) * 1.5 + 0.5,
			}));
			bubbles = Array.from({ length: 28 }, (_, i) => ({
				x: seed(i + 501) * width,
				y: seed(i + 601) * height,
				r: seed(i + 701) * 3 + 1.2,
				speed: seed(i + 801) * 28 + 14,
				drift: seed(i + 901) * Math.PI * 2,
			}));
			if (reduceMotion) draw();
		};

		const scrollProgress = () => {
			const el = scrollRef?.current;
			if (!el) return 0;
			const max = el.scrollHeight - el.clientHeight;
			return max > 0 ? el.scrollTop / max : 0;
		};

		const waveY = (
			x: number,
			base: number,
			amp: number,
			f: number,
			s: number,
		) =>
			base +
			Math.sin(x * f + time * s) * amp +
			Math.sin(x * f * 1.7 + time * s * 0.6 + 1.3) * amp * 0.45;

		const drawWave = (
			base: number,
			amp: number,
			f: number,
			s: number,
			fill: string | CanvasGradient,
		) => {
			ctx.beginPath();
			ctx.moveTo(0, height);
			for (let x = 0; x <= width + 8; x += 8) {
				ctx.lineTo(x, waveY(x, base, amp, f, s));
			}
			ctx.lineTo(width, height);
			ctx.closePath();
			ctx.fillStyle = fill;
			ctx.fill();
		};

		const draw = () => {
			// Smoothly follow scroll so the waterline has a little inertia.
			const target = easeInOut(clamp01(scrollProgress() * 1.7));
			dive = reduceMotion ? target : lerp(dive, target, 0.08);
			const water = lerp(height * 0.66, -height * 0.2, dive);

			// Sky
			const sky = ctx.createLinearGradient(0, 0, 0, Math.max(water, 1));
			sky.addColorStop(0, mix(SKY_TOP, SKY_TOP, 0));
			sky.addColorStop(1, mix(SKY_HORIZON, SKY_HORIZON, 0));
			ctx.fillStyle = sky;
			ctx.fillRect(0, 0, width, height);

			if (water > 0) {
				// Stars
				for (const star of stars) {
					if (star.y > water - 12) continue;
					const twinkle =
						0.35 +
						0.65 * (0.5 + 0.5 * Math.sin(time * star.speed + star.phase));
					ctx.fillStyle = `rgba(235,242,255,${twinkle * 0.8})`;
					ctx.beginPath();
					ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2);
					ctx.fill();
				}

				// Aurora: one soft ribbon of light across the sky
				const auroraBase = water * 0.32;
				ctx.save();
				ctx.globalCompositeOperation = "lighter";
				for (let band = 0; band < 2; band++) {
					const offset = band * 0.9;
					const thickness = height * (0.14 - band * 0.04);
					const grad = ctx.createLinearGradient(
						0,
						auroraBase - thickness,
						0,
						auroraBase + thickness,
					);
					grad.addColorStop(0, "rgba(94,242,208,0)");
					grad.addColorStop(0.55, `rgba(94,242,208,${0.075 - band * 0.025})`);
					grad.addColorStop(1, "rgba(120,160,255,0)");
					ctx.beginPath();
					for (let x = 0; x <= width + 12; x += 12) {
						const y =
							auroraBase +
							Math.sin(x * 0.0024 + time * 0.12 + offset) * height * 0.06 +
							Math.sin(x * 0.006 - time * 0.08 + offset) * height * 0.02;
						if (x === 0) ctx.moveTo(x, y - thickness);
						else ctx.lineTo(x, y - thickness);
					}
					for (let x = width + 12; x >= 0; x -= 12) {
						const y =
							auroraBase +
							Math.sin(x * 0.0024 + time * 0.12 + offset) * height * 0.06 +
							Math.sin(x * 0.006 - time * 0.08 + offset) * height * 0.02;
						ctx.lineTo(x, y + thickness * 0.6);
					}
					ctx.closePath();
					ctx.fillStyle = grad;
					ctx.fill();
				}
				ctx.restore();
			}

			// Sea body
			const sea = ctx.createLinearGradient(0, water, 0, height);
			sea.addColorStop(0, mix(SEA_SURFACE, SEA_SURFACE_DEEP, dive));
			sea.addColorStop(1, mix(SEA_SURFACE_DEEP, SEA_FLOOR, dive));

			// Back-to-front surface waves
			drawWave(water - 10, 9, 0.006, 0.5, "rgba(80,96,150,0.35)");
			drawWave(water - 2, 12, 0.0045, 0.35, "rgba(66,82,136,0.55)");
			drawWave(water + 8, 14, 0.0032, 0.25, sea);

			// Glints on the front wave
			if (water > -20 && water < height) {
				ctx.strokeStyle = "rgba(220,235,255,0.14)";
				ctx.lineWidth = 1.5;
				ctx.beginPath();
				for (let x = 0; x <= width + 8; x += 8) {
					const y = waveY(x, water + 8, 14, 0.0032, 0.25);
					if (x === 0) ctx.moveTo(x, y);
					else ctx.lineTo(x, y);
				}
				ctx.stroke();
			}

			// Underwater light rays
			if (dive > 0.02) {
				ctx.save();
				ctx.globalCompositeOperation = "lighter";
				const top = Math.max(water, 0);
				for (let i = 0; i < 6; i++) {
					const cx =
						(i + 0.5) * (width / 6) + Math.sin(time * 0.15 + i * 1.7) * 60;
					const spread = 40 + (i % 3) * 30;
					const ray = ctx.createLinearGradient(0, top, 0, height);
					ray.addColorStop(0, `rgba(170,200,255,${0.07 * dive})`);
					ray.addColorStop(1, "rgba(170,200,255,0)");
					ctx.beginPath();
					ctx.moveTo(cx - spread * 0.3, top);
					ctx.lineTo(cx + spread * 0.3, top);
					ctx.lineTo(cx + spread + 120, height);
					ctx.lineTo(cx - spread + 120, height);
					ctx.closePath();
					ctx.fillStyle = ray;
					ctx.fill();
				}
				ctx.restore();

				// Bubbles drifting up
				ctx.lineWidth = 1;
				for (const b of bubbles) {
					if (b.y < water + 20) continue;
					const x = b.x + Math.sin(time * 0.8 + b.drift) * 6;
					ctx.strokeStyle = `rgba(220,235,255,${0.28 * dive})`;
					ctx.beginPath();
					ctx.arc(x, b.y, b.r, 0, Math.PI * 2);
					ctx.stroke();
				}
			}
		};

		const tick = (now: number) => {
			const dt = Math.min((now - last) / 1000, 0.05);
			last = now;
			time += dt;
			for (const b of bubbles) {
				b.y -= b.speed * dt;
				if (b.y < -10) {
					b.y = height + 10;
					b.x = Math.random() * width;
				}
			}
			draw();
			raf = requestAnimationFrame(tick);
		};

		resize();
		window.addEventListener("resize", resize);

		const el = scrollRef?.current;
		const redrawOnScroll = () => draw();
		if (reduceMotion) {
			el?.addEventListener("scroll", redrawOnScroll, { passive: true });
		} else {
			raf = requestAnimationFrame(tick);
		}

		return () => {
			window.removeEventListener("resize", resize);
			el?.removeEventListener("scroll", redrawOnScroll);
			cancelAnimationFrame(raf);
		};
	}, [scrollRef]);

	return (
		<canvas
			ref={canvasRef}
			aria-hidden
			className={cn("pointer-events-none fixed inset-0 size-full", className)}
			style={{ background: "linear-gradient(to bottom, #0e132e, #3a487a)" }}
		/>
	);
}
