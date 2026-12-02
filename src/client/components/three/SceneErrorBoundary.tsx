import { Component, type ReactNode } from "react";
import { markIntroDone } from "../../lib/intro";

/**
 * If WebGL is unavailable (old devices, disabled GPU, privacy modes) the 3D
 * scene throws. Swallow it, release the intro, and show the 2D penguin so the
 * rest of the site still works.
 */
export class SceneErrorBoundary extends Component<
	{ children: ReactNode; onError?: () => void },
	{ failed: boolean }
> {
	state = { failed: false };

	static getDerivedStateFromError() {
		return { failed: true };
	}

	componentDidCatch(error: unknown) {
		console.warn("3D scene unavailable, using 2D fallback.", error);
		markIntroDone();
		this.props.onError?.();
	}

	render() {
		return this.state.failed ? null : this.props.children;
	}
}
