import { Component, type ReactNode } from "react";
import { markIntroDone } from "../../lib/intro";

/**
 * If WebGL is unavailable (old devices, disabled GPU, privacy modes) the 3D
 * scene throws. Swallow it, release the intro, and show the 2D penguin so the
 * rest of the site still works.
 */
export class SceneErrorBoundary extends Component<
	{ children: ReactNode },
	{ failed: boolean }
> {
	state = { failed: false };

	static getDerivedStateFromError() {
		return { failed: true };
	}

	componentDidCatch(error: unknown) {
		console.warn("3D scene unavailable, using 2D fallback.", error);
		markIntroDone();
	}

	render() {
		if (!this.state.failed) return this.props.children;
		return (
			<div
				aria-hidden
				className="pointer-events-none absolute inset-x-0 top-0 -z-10 flex h-[100dvh] items-end justify-center pb-40 lg:items-center lg:justify-end lg:pr-[12%] lg:pb-0"
			>
				<img
					src="/pengwu/sprite.png"
					alt=""
					width={256}
					height={256}
					className="animate-bob size-40 drop-shadow-[0_24px_30px_rgb(0_0_0/0.4)] lg:size-64"
				/>
			</div>
		);
	}
}
