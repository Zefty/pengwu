import { createContext, type RefObject, useContext } from "react";

/**
 * The page scrolls inside the ScrollArea viewport, not the window, so every
 * scroll-linked effect needs this element as its container / IO root.
 */
export const ScrollContainerContext =
	createContext<RefObject<HTMLDivElement | null> | null>(null);

export function useScrollContainer() {
	const ref = useContext(ScrollContainerContext);
	if (!ref) {
		throw new Error("useScrollContainer must be used inside <AppWrapper>");
	}
	return ref;
}

export function scrollToSection(
	container: HTMLElement | null,
	id: string,
	behavior: ScrollBehavior = "smooth",
) {
	if (!container) return;
	const target = id === "home" ? null : document.getElementById(id);
	const top = target ? target.offsetTop : 0;
	const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	// Don't touch history here: TanStack Router's scroll restoration would
	// reset the position mid-scroll.
	container.scrollTo({ top, behavior: reduce ? "auto" : behavior });
}
