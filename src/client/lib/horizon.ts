/**
 * Where the sea meets the sky on screen.
 *
 * The hero registers the element it reserves for the iceberg, and the 3D
 * scene reports how far below that element's top the waterline sits, so the
 * background's horizon lines up with the iceberg wherever the layout puts it
 * and scrolls with it. Read every frame by the ocean background, so it is a
 * plain mutable object rather than React state.
 */
type Horizon = {
	el: HTMLElement | null;
	/** px from the element's top; null until the 3D scene has been fitted */
	offset: number | null;
};

export const horizon: Horizon = { el: null, offset: null };

const listeners = new Set<() => void>();
const notify = () => {
	for (const listener of listeners) listener();
};

export function setHorizonElement(el: HTMLElement | null) {
	horizon.el = el;
	if (!el) horizon.offset = null;
	notify();
}

export function setHorizonOffset(offset: number | null) {
	horizon.offset = offset;
	notify();
}

export function subscribeHorizon(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** Horizon y in CSS px from the top of the viewport. */
export function horizonY(viewportHeight: number, scrollTop: number) {
	if (!horizon.el) return viewportHeight * 0.62 - scrollTop;
	const rect = horizon.el.getBoundingClientRect();
	return rect.top + (horizon.offset ?? rect.height * 0.6);
}
