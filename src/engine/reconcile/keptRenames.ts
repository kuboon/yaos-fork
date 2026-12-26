/**
 * A gone file's kept rename (SyncedRecord.renamedTo) follows the file. The record keeps the rename observed before ns
 * was ready; the user's next one starts at its target, and was matched with nothing the record says: a file renamed
 * away and back stood at its synced path while the record called it gone, so once ns was ready the doc was written
 * again at its remote path and the file, with the edits made meanwhile, became a new doc (sweep seed 863461058). The
 * later renames are taken into the record, in one commit, before a pass plans; they leave the observed ones with it.
 */

import type { ObservedRename, PathKeyFn } from "../../core/types";
import type { SyncedRecord } from "../store/schema";
import type { Ctx } from "./context";

export interface KeptFollow {
	readonly put: readonly SyncedRecord[];
	readonly used: readonly ObservedRename[];
}

export function followKeptRenames(synced: Iterable<SyncedRecord>, renames: readonly ObservedRename[], has: (key: string) => boolean, localComplete: boolean, pk: PathKeyFn): KeptFollow {
	const put: SyncedRecord[] = [];
	const used: ObservedRename[] = [];
	const events = [...renames].sort((a, b) => a.atMs - b.atMs);
	for (const s of synced) {
		if (!s.fileGone || !s.renamedTo) continue;
		let at = s.renamedTo;
		const chain: ObservedRename[] = [];
		for (const e of events) {
			if (e.atMs <= at.atMs || pk(e.from) !== pk(at.to)) continue;
			at = { to: e.to, atMs: e.atMs };
			chain.push(e);
		}
		if (chain.length === 0) continue;
		const { fileGone: _gone, renamedTo: _to, ...live } = s;
		if (pk(at.to) !== s.pathKey) put.push({ ...live, fileGone: true, renamedTo: at });
		else if (has(s.pathKey)) put.push(live); // back where it was synced
		else if (localComplete) put.push({ ...live, fileGone: true }); // back, then deleted
		else continue;
		used.push(...chain);
	}
	return { put, used };
}

export async function applyKeptRenames(ctx: Ctx): Promise<void> {
	// Those a store kept while no runtime ran are renames as well (compose/offlineFiles.ts).
	const renames = [...ctx.renames, ...(ctx.deps.epochRenames?.() ?? [])];
	if (renames.length === 0) return;
	const { put, used } = followKeptRenames(ctx.store.synced.values(), renames, (k) => ctx.local.has(k as SyncedRecord["pathKey"]), ctx.localComplete, ctx.pk);
	if (put.length === 0) return;
	await ctx.commit({ syncedPut: put });
	const gone = new Set(used);
	ctx.renames = ctx.renames.filter((r) => !gone.has(r));
}
