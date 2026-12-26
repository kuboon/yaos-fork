/** The host's last complete file listing with the vault events after it applied (ComposedEngine keeps both for the next runtime). */

import { pathKey } from "../../core/paths/pathKey";
import type { PathKey } from "../../core/types";
import type { VaultEvent } from "../../ports/vault";
import type { LocalObservation } from "../../protocol/messages";

/** A rename is a delete and a create here. A file whose stat an event did not have is listed empty: every listed file is read. */
export function foldEvents(listing: readonly LocalObservation[], events: readonly VaultEvent[]): LocalObservation[] {
	const files = new Map<PathKey, LocalObservation>(listing.map((o) => [pathKey(o.stat.path), o]));
	for (const e of events) {
		if (e.t === "delete") files.delete(pathKey(e.path));
		else {
			if (e.t === "rename") files.delete(pathKey(e.from));
			const path = e.t === "rename" ? e.to : e.path;
			files.set(pathKey(path), { stat: e.stat ?? { path, size: 0, mtimeMs: 0, ctimeMs: 0 } });
		}
	}
	return [...files.values()];
}
