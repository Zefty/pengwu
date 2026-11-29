/**
 * Lets DOM UI (buttons, links) talk to the 3D penguin: e.g. pressing
 * "Waddle this way" makes the penguin hop and say something before the page
 * scrolls away.
 */
export type PenguinCommand = { type: "hop"; say?: string };

type Listener = (command: PenguinCommand) => void;
const listeners = new Set<Listener>();

export const penguinBus = {
	emit(command: PenguinCommand) {
		for (const listener of listeners) listener(command);
	},
	subscribe(listener: Listener) {
		listeners.add(listener);
		return () => {
			listeners.delete(listener);
		};
	},
};
