import { useSyncExternalStore } from "react";

/**
 * Tiny global signal flipped once the 3D scene has loaded and the loader has
 * started fading out. The hero copy waits for it so the two don't compete.
 */
let introDone = false;
const listeners = new Set<() => void>();

export function markIntroDone() {
	if (introDone) return;
	introDone = true;
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useIntroDone() {
	return useSyncExternalStore(
		subscribe,
		() => introDone,
		() => false,
	);
}
