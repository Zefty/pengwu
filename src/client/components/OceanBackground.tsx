import { useEffect, useRef } from "react";
import { horizonY, subscribeHorizon } from "../lib/horizon";
import { cn } from "../lib/utils";

/*
 * The whole night scene is one fragment shader: sky, stars, moon, aurora,
 * the sea with moonlight glittering on it, and the underwater view the page
 * sinks into as you scroll. Everything is procedural (1D noise where
 * possible) so it stays cheap enough for phones.
 */
const VERTEX = /* glsl */ `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const FRAGMENT = /* glsl */ `
precision highp float;
uniform vec2 uRes;      // viewport, CSS px
uniform float uScale;   // device px per CSS px
uniform float uTime;
uniform float uHorizon; // CSS px from the top
uniform float uScroll;  // CSS px scrolled, moves the sky with the page
uniform float uDepth;   // 0..1 how far down the page
uniform vec3 uMoon;     // x, y (CSS px), radius

const vec3 SKY_TOP = vec3(0.024, 0.031, 0.094);
const vec3 SKY_MID = vec3(0.055, 0.07, 0.18);
const vec3 SKY_LOW = vec3(0.16, 0.16, 0.34);
const vec3 SEA_FAR = vec3(0.13, 0.15, 0.31);
const vec3 SEA_NEAR = vec3(0.02, 0.03, 0.09);

float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }

float noise1(float x) {
  float i = floor(x); float f = fract(x);
  return mix(hash11(i), hash11(i + 1.0), f * f * (3.0 - 2.0 * f));
}
float fbm1(float x) {
  float v = 0.0; float a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise1(x); x = x * 2.03 + 13.7; a *= 0.5; }
  return v / 0.9375;
}
float noise2(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
             mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm2(vec2 p) {
  float v = 0.0; float a = 0.5;
  for (int i = 0; i < 3; i++) { v += a * noise2(p); p = p * 2.07 + vec2(17.1, 9.2); a *= 0.5; }
  return v / 0.875;
}

// Aurora: two curtains with a crisp lower hem and vertical rays that fade up.
vec3 aurora(vec2 p, float h) {
  // h divides below: once the horizon scrolls off the top it goes negative
  // and exp() overflows to inf, which paints the screen white.
  h = max(h, 1.0);
  vec3 col = vec3(0.0);
  for (int k = 0; k < 2; k++) {
    float fk = float(k);
    float x = p.x + fk * 517.0;
    float hem = h * (0.5 + fk * 0.12)
      + (fbm1(x * 0.0017 + uTime * (0.016 + fk * 0.008) + fk * 7.0) - 0.5) * h * 0.5;
    float dy = hem - p.y;
    float edge = smoothstep(-2.0, 12.0, dy);
    float rise = exp(-max(dy, 0.0) / (h * (0.22 - fk * 0.07)));
    float warp = fbm1(x * 0.004 - uTime * 0.025) * 9.0;
    float rays = noise1(x * 0.055 + warp + uTime * 0.08);
    rays = 0.3 + 0.7 * rays * rays;
    float bright = smoothstep(0.3, 0.72, fbm1(x * 0.0011 + uTime * 0.01 + fk * 31.0));
    vec3 tint = mix(vec3(0.2, 0.95, 0.66), vec3(0.52, 0.36, 1.0), smoothstep(0.0, h * 0.32, dy));
    col += tint * edge * rise * rays * bright * (0.34 - fk * 0.14);
  }
  return col;
}

float starLayer(vec2 p, float cell, float density, float seed) {
  vec2 g = floor(p / cell);
  float on = step(1.0 - density, hash12(g + seed + 17.0));
  float b = hash12(g + seed + 41.0);
  vec2 d = p - (g + 0.15 + hash22(g + seed) * 0.7) * cell;
  float r = mix(0.35, 1.05, b * b);
  float twinkle = 0.55 + 0.45 * sin(uTime * (0.7 + b * 2.4) + b * 60.0);
  return on * smoothstep(r + 0.7, r - 0.3, length(d)) * twinkle * (0.35 + 0.65 * b);
}

float brightStars(vec2 p) {
  float cell = 150.0;
  vec2 g = floor(p / cell);
  float on = step(0.7, hash12(g + 9.1));
  vec2 d = p - (g + 0.2 + hash22(g + 3.3) * 0.6) * cell;
  float l = length(d);
  float twinkle = 0.7 + 0.3 * sin(uTime * 1.3 + hash12(g) * 50.0);
  float core = smoothstep(1.7, 0.3, l);
  float halo = exp(-l * 0.4) * 0.3;
  float spikes = (exp(-abs(d.x) * 1.3) * exp(-abs(d.y) * 0.22)
                + exp(-abs(d.y) * 1.3) * exp(-abs(d.x) * 0.22)) * 0.16;
  return on * (core + halo + spikes) * twinkle;
}

vec3 sky(vec2 p, float h) {
  float t = clamp(p.y / max(h, 1.0), 0.0, 1.0);
  vec3 col = mix(SKY_TOP, SKY_MID, smoothstep(0.0, 0.65, t));
  col = mix(col, SKY_LOW, smoothstep(0.5, 1.0, t));
  // haze glowing along the horizon
  col += vec3(0.2, 0.2, 0.4) * exp(-(h - p.y) / 70.0) * 0.45;

  vec3 au = aurora(p, h);
  col += au;

  // Stars live in page space so they scroll away with the sky.
  vec2 sp = vec2(p.x, p.y + uScroll);
  float vis = smoothstep(h, h * 0.5, p.y) * (1.0 - clamp(dot(au, vec3(2.0)), 0.0, 0.75));
  vec2 md = p - uMoon.xy;
  float ml = length(md);
  vis *= smoothstep(uMoon.z * 2.5, uMoon.z * 7.0, ml);
  float s = starLayer(sp, 22.0, 0.18, 1.0) + starLayer(sp, 46.0, 0.22, 7.0) * 1.2;
  vec3 starTint = mix(vec3(0.75, 0.82, 1.0), vec3(1.0, 0.93, 0.82), hash12(floor(sp / 46.0)));
  col += starTint * s * vis * 0.9;
  col += vec3(0.88, 0.92, 1.0) * brightStars(sp) * vis;

  // Moon with soft halo and faint maria.
  float R = uMoon.z;
  col += vec3(0.5, 0.58, 0.95) * (exp(-ml / (R * 6.0)) * 0.14 + exp(-ml / (R * 1.6)) * 0.28);
  float disc = smoothstep(R + 0.8, R - 0.8, ml);
  float maria = fbm2(md * (2.2 / R) + 3.0);
  vec3 moon = vec3(0.98, 0.96, 0.9) * (0.86 + 0.14 * smoothstep(0.62, 0.42, maria));
  moon *= 0.86 + 0.14 * sqrt(max(0.0, 1.0 - (ml / R) * (ml / R)));
  col = mix(col, moon, disc);
  return col;
}

// Wave height on the water plane. q.x runs across, q.y away from the viewer.
// zpx is how much q.y changes per screen pixel: octaves that would alias
// there fade to their average, so the sea smooths out toward the horizon.
float waveHeight(vec2 q, float zpx) {
  float t = uTime;
  float a1 = smoothstep(0.45, 0.12, 2.6 * zpx);
  float a2 = smoothstep(0.45, 0.12, 6.0 * zpx);
  float a3 = smoothstep(0.45, 0.12, 13.0 * zpx);
  return mix(0.5, noise2(vec2(q.x * 0.7 + t * 0.03, q.y * 2.6 - t * 0.35)), a1) * 0.55
       + mix(0.5, noise2(vec2(q.x * 1.6 - t * 0.05, q.y * 6.0 - t * 0.6)), a2) * 0.3
       + mix(0.5, noise2(vec2(q.x * 3.6 + t * 0.08, q.y * 13.0 - t * 0.95)), a3) * 0.15;
}

vec3 sea(vec2 p, float h) {
  float H = uRes.y;
  float d = p.y - h;
  vec3 col = mix(SEA_FAR, SEA_NEAR, smoothstep(0.0, H * 0.6, d));

  // Project the pixel onto a water plane one unit below the camera.
  float k = d + 2.0;
  float focal = H * 1.1;
  vec2 q = vec2((p.x - uRes.x * 0.5) / k, focal / k);
  float zpx = focal / (k * k);
  float wave = waveHeight(q, zpx);
  float e = max(zpx * 1.5, 0.01);
  float slope = clamp((waveHeight(q + vec2(0.0, e), zpx) - wave) / e * 0.35, -1.0, 1.0);

  // Faces tipped away from the viewer catch the bright sky near the horizon.
  float catchLight = smoothstep(0.05, 0.8, -slope);
  float near = smoothstep(0.0, H * 0.35, d);
  col *= 0.8 + 0.45 * wave;
  col += SKY_LOW * catchLight * (0.22 - 0.1 * near);

  // Moonlight path: a soft column plus glints on the wave faces.
  float gw = 6.0 + d * 0.32;
  float gx = (p.x - uMoon.x) / gw;
  float column = exp(-gx * gx);
  float flicker = noise2(vec2(p.x / (1.3 + d * 0.05), p.y / (0.8 + d * 0.025)) + vec2(uTime * 0.3, -uTime * 1.2));
  float glint = smoothstep(0.35, 0.9, -slope) * smoothstep(0.35, 0.75, flicker);
  // Close to the horizon the waves are too small to see: shimmer instead.
  glint = mix(smoothstep(0.62, 0.92, flicker), glint, smoothstep(0.3, 0.08, zpx * 6.0));
  float fade = exp(-d / (H * 0.45));
  col += vec3(1.0, 0.96, 0.86) * column * (0.05 + glint * 1.1) * fade;
  col += vec3(0.5, 0.58, 0.95) * exp(-abs(p.x - uMoon.x) / (50.0 + d * 0.9)) * 0.06 * fade;

  // Aurora mirrored on the water near the horizon.
  if (d < 160.0 && h > 0.0) {
    float wobble = (noise2(vec2(p.x * 0.05, d * 0.35 - uTime * 0.6)) - 0.5) * (2.0 + d * 0.08);
    col += aurora(vec2(p.x + wobble, h - d * 1.4 - 4.0), h) * 0.32 * exp(-d / 60.0);
  }

  // Bright seam where sky meets sea.
  col += vec3(0.32, 0.36, 0.66) * exp(-d / 2.5) * 0.35;
  return col;
}

vec3 underwater(vec2 p, float h) {
  float H = uRes.y;
  float y = p.y / H;
  vec3 top = mix(vec3(0.07, 0.14, 0.29), vec3(0.035, 0.065, 0.16), uDepth);
  vec3 bot = mix(vec3(0.025, 0.04, 0.11), vec3(0.01, 0.016, 0.05), uDepth);
  vec3 col = mix(top, bot, smoothstep(-0.1, 1.1, y));

  // The surface glowing overhead, fading as you sink.
  col += vec3(0.3, 0.46, 0.72) * exp(-(p.y - h) / (H * 0.22)) * 0.28;

  // Light shafts slanting down from the surface.
  float sx = p.x + p.y * 0.32;
  float shafts = smoothstep(0.48, 0.78, fbm1(sx * 0.0042 + uTime * 0.03));
  shafts *= 0.45 + 0.55 * noise1(sx * 0.02 - uTime * 0.06);
  col += vec3(0.32, 0.52, 0.8) * shafts * exp(-p.y / (H * 0.8)) * 0.16 * (1.0 - uDepth * 0.5);

  // Specks drifting upward.
  vec2 q = vec2(p.x, p.y + uScroll * 0.35 + uTime * 16.0);
  float cell = 52.0;
  vec2 g = floor(q / cell);
  vec2 o = hash22(g + 5.0);
  vec2 dd = q - (g + 0.2 + 0.6 * o) * cell;
  dd.x += sin(uTime * 0.7 + o.y * 20.0) * 3.0;
  float on = step(0.62, hash12(g + 2.0));
  float r = 0.6 + o.x * 1.1;
  col += vec3(0.6, 0.76, 0.98) * on * smoothstep(r + 0.8, r - 0.4, length(dd)) * 0.22 * (1.0 - y * 0.5);
  return col;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y * uScale - gl_FragCoord.y) / uScale;
  float h = uHorizon;
  float H = uRes.y;
  vec3 col;
  if (p.y < h) {
    col = sky(p, h);
  } else {
    col = sea(p, h);
    float under = smoothstep(H * 0.12, -H * 0.45, h);
    if (under > 0.0) col = mix(col, underwater(p, h), under);
  }
  // Dither to hide gradient banding.
  col += (hash12(gl_FragCoord.xy + fract(uTime)) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}
`;

function compile(gl: WebGLRenderingContext, type: number, source: string) {
	const shader = gl.createShader(type);
	if (!shader) return null;
	gl.shaderSource(shader, source);
	gl.compileShader(shader);
	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		console.warn(gl.getShaderInfoLog(shader));
		gl.deleteShader(shader);
		return null;
	}
	return shader;
}

function createProgram(gl: WebGLRenderingContext) {
	const vs = compile(gl, gl.VERTEX_SHADER, VERTEX);
	const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
	if (!vs || !fs) return null;
	const program = gl.createProgram();
	if (!program) return null;
	gl.attachShader(program, vs);
	gl.attachShader(program, fs);
	gl.linkProgram(program);
	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
		console.warn(gl.getProgramInfoLog(program));
		return null;
	}
	return program;
}

// Cap the backing store so huge or very dense screens stay cheap.
const MAX_PIXELS = 2_400_000;

/**
 * Full-viewport night scene behind the whole site. The horizon tracks the
 * iceberg's waterline (see lib/horizon), so scrolling down sinks the camera
 * below the surface along with the berg.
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
		const gl = canvas.getContext("webgl", {
			alpha: false,
			antialias: false,
			depth: false,
			stencil: false,
			powerPreference: "low-power",
		});
		// No WebGL: the CSS gradient on the canvas element stays as the backdrop.
		if (!gl) return;

		const reduceMotion = window.matchMedia(
			"(prefers-reduced-motion: reduce)",
		).matches;

		let program: WebGLProgram | null = null;
		let u: Record<string, WebGLUniformLocation | null> = {};
		let width = 0;
		let height = 0;
		let scale = 1;
		let raf = 0;
		let start = performance.now();
		let lost = false;

		const init = () => {
			program = createProgram(gl);
			if (!program) return false;
			// biome-ignore lint/correctness/useHookAtTopLevel: WebGL call, not a React hook
			gl.useProgram(program);
			const buffer = gl.createBuffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
			// One triangle that covers the screen.
			gl.bufferData(
				gl.ARRAY_BUFFER,
				new Float32Array([-1, -1, 3, -1, -1, 3]),
				gl.STATIC_DRAW,
			);
			const loc = gl.getAttribLocation(program, "aPos");
			gl.enableVertexAttribArray(loc);
			gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
			u = Object.fromEntries(
				[
					"uRes",
					"uScale",
					"uTime",
					"uHorizon",
					"uScroll",
					"uDepth",
					"uMoon",
				].map((name) => [
					name,
					gl.getUniformLocation(program as WebGLProgram, name),
				]),
			);
			return true;
		};

		const resize = () => {
			width = window.innerWidth;
			height = window.innerHeight;
			scale = Math.min(window.devicePixelRatio || 1, 1.5);
			if (width * height * scale * scale > MAX_PIXELS) {
				scale = Math.sqrt(MAX_PIXELS / (width * height));
			}
			canvas.width = Math.round(width * scale);
			canvas.height = Math.round(height * scale);
			gl.viewport(0, 0, canvas.width, canvas.height);
			if (reduceMotion) draw();
		};

		const draw = () => {
			if (!program || lost) return;
			const el = scrollRef?.current;
			const scrollTop = el?.scrollTop ?? 0;
			const max = el ? el.scrollHeight - el.clientHeight : 0;
			const depth = max > 0 ? Math.min(1, scrollTop / max) : 0;
			const h = horizonY(height, scrollTop);

			// The moon hangs over the sea on the iceberg's side of the screen.
			const restHorizon = h + scrollTop;
			const wide = width >= 768;
			const moonR = Math.min(Math.max(Math.min(width, height) * 0.022, 11), 21);
			const moonX = width * (wide ? 0.9 : 0.84);
			const moonY =
				Math.min(
					Math.max(restHorizon * (wide ? 0.3 : 0.2), 92),
					restHorizon - 60,
				) - scrollTop;

			const time = reduceMotion
				? 40
				: ((performance.now() - start) / 1000) % 3600;
			gl.uniform2f(u.uRes, width, height);
			gl.uniform1f(u.uScale, scale);
			gl.uniform1f(u.uTime, time);
			gl.uniform1f(u.uHorizon, h);
			gl.uniform1f(u.uScroll, scrollTop);
			gl.uniform1f(u.uDepth, depth);
			gl.uniform3f(u.uMoon, moonX, moonY, moonR);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
		};

		const tick = () => {
			draw();
			raf = requestAnimationFrame(tick);
		};

		const onLost = (e: Event) => {
			e.preventDefault();
			lost = true;
			cancelAnimationFrame(raf);
		};
		const onRestored = () => {
			lost = false;
			start = performance.now();
			if (!init()) return;
			resize();
			if (!reduceMotion) raf = requestAnimationFrame(tick);
			else draw();
		};

		if (!init()) return;
		canvas.addEventListener("webglcontextlost", onLost);
		canvas.addEventListener("webglcontextrestored", onRestored);
		resize();
		window.addEventListener("resize", resize);

		const el = scrollRef?.current;
		let unsubscribe = () => {};
		if (reduceMotion) {
			el?.addEventListener("scroll", draw, { passive: true });
			unsubscribe = subscribeHorizon(draw);
			draw();
		} else {
			raf = requestAnimationFrame(tick);
		}

		return () => {
			cancelAnimationFrame(raf);
			window.removeEventListener("resize", resize);
			el?.removeEventListener("scroll", draw);
			canvas.removeEventListener("webglcontextlost", onLost);
			canvas.removeEventListener("webglcontextrestored", onRestored);
			unsubscribe();
		};
	}, [scrollRef]);

	return (
		<canvas
			ref={canvasRef}
			aria-hidden
			className={cn("pointer-events-none fixed inset-0 size-full", className)}
			style={{
				background: "linear-gradient(to bottom, #070a1f, #232a57 62%, #0b1230)",
			}}
		/>
	);
}
