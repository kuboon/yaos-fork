import type { NativeQuitWindow } from "./desktopQuitGuard";

/** The desktop window YAOS needs: the native close guard, and the session flush that persists secrets. */
export type ElectronWindow = NativeQuitWindow & { readonly webContents: { readonly session: { flushStorageData(): void } } };

function field(o: unknown, key: string): unknown {
	return typeof o === "object" && o !== null ? (o as Record<string, unknown>)[key] : undefined;
}

function isFunction(f: unknown): f is (...args: never[]) => unknown {
	return typeof f === "function";
}

/** `electron.remote.getCurrentWindow()` from Obsidian's desktop renderer global, checked before use; null when any
 * part of it is missing (the caller refuses to start sync then). */
export function currentElectronWindow(host: object): ElectronWindow | null {
	const remote = field(field(host, "electron"), "remote");
	const getCurrentWindow = field(remote, "getCurrentWindow");
	if (!isFunction(getCurrentWindow)) return null;
	const win: unknown = Reflect.apply(getCurrentWindow, remote, []);
	return isElectronWindow(win) ? win : null;
}

function isElectronWindow(w: unknown): w is ElectronWindow {
	return isFunction(field(w, "on")) && isFunction(field(w, "removeListener")) && isFunction(field(w, "setEnabled"))
		&& isFunction(field(field(field(w, "webContents"), "session"), "flushStorageData"));
}
