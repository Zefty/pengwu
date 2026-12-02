import { useEffect, useState } from "react";
import { useScrollContainer } from "../lib/scroll";

/** Tracks which section currently sits in the middle band of the viewport. */
export function useActiveSection(ids: readonly string[]) {
	const containerRef = useScrollContainer();
	const [active, setActive] = useState(ids[0]);

	useEffect(() => {
		const root = containerRef.current;
		if (!root) return;
		const observer = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (entry.isIntersecting) setActive(entry.target.id);
				}
			},
			{ root, rootMargin: "-45% 0px -50% 0px" },
		);
		for (const id of ids) {
			const el = document.getElementById(id);
			if (el) observer.observe(el);
		}
		return () => observer.disconnect();
	}, [containerRef, ids]);

	return active;
}
