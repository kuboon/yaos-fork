/** What a device keeps of its files while no runtime runs (offlineFiles.ts): renames, and records whose file is gone. */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ContentHash, DiskFingerprint, DocId, ObservedRename, PathKey, Seq, VaultId } from "../../core/types";
import { MemStoragePort } from "../../sim/storage";
import type { YS } from "../store/repo";
import { DB_NAME_PREFIX, DB_SCHEMA_VERSION, STORE, STORE_SPECS, type MetaPathMove, type SyncedRecord } from "../store/schema";
import { foldRenames, keepRenames, markMissing } from "./offlineFiles";

const VAULT = "vault" as VaultId;
const NAME = `${DB_NAME_PREFIX}:vault:e1:inst`;
const rn = (from: string, to: string, atMs: number): ObservedRename => ({ from: from, to: to, atMs });
const rec = (id: string, path: string): SyncedRecord => ({
	docId: id as DocId, path: path, pathKey: path as PathKey, kind: "markdown", contentHash: "ab".repeat(32) as ContentHash,
	fingerprint: "" as DiskFingerprint, size: 3, mtimeMs: 0, bodyVersion: null, blobRev: 0 as Seq, nsTouchSeq: 2 as Seq, hasBase: true, syncedAtMs: 0,
});
const folded = (...renames: ObservedRename[]): string[] => [...foldRenames([], renames).values()].map((m) => `${m.from}>${m.to}@${m.atMs}`);

async function store(recs: readonly SyncedRecord[]): Promise<{ storage: MemStoragePort; read: () => Promise<{ synced: SyncedRecord[]; moves: MetaPathMove[] }> }> {
	const storage = new MemStoragePort();
	const db = await storage.open<YS>(NAME, DB_SCHEMA_VERSION, STORE_SPECS);
	await db.tx([STORE.synced], "readwrite", async (tx) => {
		for (const r of recs) tx.put(STORE.synced, r);
	});
	return {
		storage,
		read: () => db.tx([STORE.synced, STORE.meta], "readonly", async (tx) => ({
			synced: await tx.getAll(STORE.synced),
			moves: (await tx.getAll(STORE.meta)).filter((m): m is MetaPathMove => m.key.startsWith("pathMove:") && "to" in m),
		})),
	};
}

test("foldRenames: one record per moved file; back home none; a second file off the path does not take the first one's record", () => {
	assert.deepEqual(folded(rn("a", "b", 1), rn("b", "c", 2)), ["a>c@2"]);
	assert.deepEqual(folded(rn("a", "b", 1), rn("b", "a", 2)), []);
	assert.deepEqual(folded(rn("a", "b", 1), rn("a", "x", 2)), ["a>b@1"]);
});

test("keepRenames: chains fold over an app restart; no store takes nothing", async () => {
	const { storage, read } = await store([]);
	assert.equal(await keepRenames(storage, VAULT, "inst", [rn("a.md", "b.md", 1)]), true);
	assert.equal(await keepRenames(storage, VAULT, "inst", [rn("b.md", "c.md", 2)]), true);
	assert.deepEqual((await read()).moves.map((m) => [m.from, m.to]), [["a.md", "c.md"]]);
	assert.equal(await keepRenames(storage, VAULT, "other", [rn("a.md", "b.md", 1)]), false);
});

test("markMissing: a file a complete listing lacks is gone, with where its rename took it (soak seed 223031534)", async () => {
	const { storage, read } = await store([rec("d1", "a.md"), rec("d2", "b.md"), rec("d3", "c.md")]);
	await keepRenames(storage, VAULT, "inst", [rn("b.md", "moved.md", 7)]);
	assert.equal(await markMissing(storage, VAULT, "inst", new Set(["c.md", "moved.md"] as PathKey[])), 2);
	const by = new Map((await read()).synced.map((s) => [s.docId as string, s]));
	assert.deepEqual([by.get("d1")!.fileGone, by.get("d1")!.renamedTo], [true, undefined]);
	assert.deepEqual([by.get("d2")!.fileGone, by.get("d2")!.renamedTo], [true, { to: "moved.md", atMs: 7 }]);
	assert.equal(by.get("d3")!.fileGone, undefined);
	assert.equal(await markMissing(storage, VAULT, "inst", new Set(["c.md"] as PathKey[])), 0, "marked once");
});

test("markMissing: a listing that lost most of the vault marks nothing (the brake: a decided delete is not braked again)", async () => {
	const recs = Array.from({ length: 200 }, (_, i) => rec(`d${i}`, `n${i}.md`));
	const { storage, read } = await store(recs);
	assert.equal(await markMissing(storage, VAULT, "inst", new Set(["n0.md"] as PathKey[])), 0);
	assert.equal((await read()).synced.some((s) => s.fileGone), false);
});
