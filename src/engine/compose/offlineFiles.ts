/**
 * What a device sees of its files while no VaultRuntime runs (a key-missing device's key reader), kept in the store the
 * next runtime opens. A runtime waiting for ns records the same (planner liveMissing `fileGone`, `renamedTo`). In memory
 * alone it died with the app, and a file created at a vacated path then read as an edit of the doc that had left it:
 * what the new file lacked was deleted for every device, their own edits with it (soak seed 223031534).
 */

import { applyBrake, brakeKey, DEFAULT_BRAKE, EMPTY_WINDOW } from "../../core/plan/brake";
import { pathKey } from "../../core/paths/pathKey";
import type { ObservedRename, PathKey, VaultId } from "../../core/types";
import type { StoragePort } from "../../ports/storage";
import { pathMoveKey } from "../runtime/mirrors";
import type { YS } from "../store/repo";
import { DB_SCHEMA_VERSION, STORE, STORE_SPECS, type MetaPathMove } from "../store/schema";
import { storeDbs } from "./knownEpoch";

const MOVES = { lower: "pathMove:", upper: "pathMove;", upperOpen: true };

/** Every epoch's store of the install: a key-missing device never migrates, and the runtime opens the one it finds. */
async function eachStore(storage: StoragePort, vaultId: VaultId, storeKey: string, run: (db: Awaited<ReturnType<typeof storage.open<YS>>>) => Promise<void>): Promise<number> {
	const dbs = await storeDbs(storage, vaultId, storeKey);
	for (const { name } of dbs) {
		const db = await storage.open<YS>(name, DB_SCHEMA_VERSION, STORE_SPECS);
		try {
			await run(db);
		} finally {
			db.close();
		}
	}
	return dbs.length;
}

/** Keep renames as the planner's observed ones (MetaPathMove, read by EpochBases). False when there is no store. */
export async function keepRenames(storage: StoragePort, vaultId: VaultId, storeKey: string, renames: readonly ObservedRename[]): Promise<boolean> {
	return await eachStore(storage, vaultId, storeKey, (db) => db.tx([STORE.meta], "readwrite", async (tx) => {
		const had = (await tx.getAll(STORE.meta, MOVES)).filter((r): r is MetaPathMove => r.key.startsWith("pathMove:") && "to" in r);
		const now = foldRenames(had, renames);
		for (const m of had) if (!now.has(m.key)) tx.delete(STORE.meta, m.key);
		for (const m of now.values()) if (!had.includes(m)) tx.put(STORE.meta, m);
	})) > 0;
}

/** One record per file that moved: where it was first, where it is now. A file back at its source has none. */
export function foldRenames(had: readonly MetaPathMove[], renames: readonly ObservedRename[]): Map<MetaPathMove["key"], MetaPathMove> {
	const out = new Map(had.map((m) => [m.key, m]));
	for (const r of renames) {
		const from = pathKey(r.from);
		const moved = [...out.values()].find((m) => pathKey(m.to) === from);
		if (moved && pathKey(moved.from) === pathKey(r.to)) out.delete(moved.key);
		else if (moved) out.set(moved.key, { ...moved, to: r.to, atMs: r.atMs });
		// A second file off the same path: the first was the doc's.
		else if (!out.has(pathMoveKey(from))) out.set(pathMoveKey(from), { key: pathMoveKey(from), from: r.from, to: r.to, atMs: r.atMs });
	}
	return out;
}

/**
 * Mark the records whose file a complete listing (`present`) does not have: gone, with where a kept rename took it. A
 * decided delete is not braked again, so the marks pass the brake as the planner's do (a listing that shrank, a mass
 * delete); held, the records stay as they are for the runtime's own pass. Returns how many were marked.
 */
export async function markMissing(storage: StoragePort, vaultId: VaultId, storeKey: string, present: ReadonlySet<PathKey>): Promise<number> {
	let marked = 0;
	await eachStore(storage, vaultId, storeKey, (db) => db.tx([STORE.meta, STORE.synced], "readwrite", async (tx) => {
		const synced = await tx.getAll(STORE.synced);
		const missing = synced.filter((s) => !s.fileGone && !present.has(s.pathKey));
		if (missing.length === 0) return;
		const moves = new Map((await tx.getAll(STORE.meta, MOVES)).map((r) => [r.key, r]));
		const units = missing.map((s) => ({ ops: [], destructive: "nsDelete" as const, brakeKey: brakeKey("nsDelete", s.docId, s.path, s.contentHash), path: s.path }));
		const { held } = applyBrake(units, {
			config: DEFAULT_BRAKE, syncedCount: synced.length, liveLocalCount: present.size, approval: null,
			window: { ...EMPTY_WINDOW, nsDelete: synced.filter((s) => s.fileGone).length },
		});
		if (held.length > 0) return;
		for (const s of missing) {
			const m = moves.get(pathMoveKey(s.pathKey));
			tx.put(STORE.synced, { ...s, fileGone: true, ...(m && "to" in m ? { renamedTo: { to: m.to, atMs: m.atMs } } : {}) });
		}
		marked += missing.length;
	}));
	return marked;
}
