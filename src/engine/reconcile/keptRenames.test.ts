/** A gone file's kept rename follows the file (keptRenames.ts; sweep seed 863461058). */

import assert from "node:assert/strict";
import { test } from "node:test";
import { S, pk } from "../../core/plan/testkit/planFixtures";
import type { ObservedRename } from "../../core/types";
import type { SyncedRecord } from "../store/schema";
import { followKeptRenames } from "./keptRenames";

const rn = (from: string, to: string, atMs: number): ObservedRename => ({ from, to, atMs });
const rec = (over: Parameters<typeof S>[2] = {}): SyncedRecord => ({ ...S("d1", "a.md", over), syncedAtMs: 0 });
const gone = rec({ fileGone: true, renamedTo: { to: "b.md", atMs: 5 } });
const follow = (renames: ObservedRename[], files: string[], complete = true) => followKeptRenames([gone], renames, (k) => files.includes(k), complete, pk);

test("kept rename: the file renamed on is followed; an older rename and another file's are not", () => {
	const on = rn("b.md", "c.md", 6);
	const r = follow([rn("b.md", "old.md", 4), on, rn("x.md", "y.md", 7)], ["c.md"]);
	assert.deepEqual(r, { put: [{ ...gone, renamedTo: { to: "c.md", atMs: 6 } }], used: [on] });
	assert.deepEqual(follow([rn("x.md", "y.md", 7)], []), { put: [], used: [] });
});

test("kept rename: back at its synced path the file is there again; deleted after that it is gone with no rename", () => {
	const back = rn("b.md", "a.md", 6);
	assert.deepEqual(follow([back], ["a.md"]), { put: [rec()], used: [back] });
	assert.deepEqual(follow([back], []), { put: [rec({ fileGone: true })], used: [back] });
	assert.deepEqual(follow([back], [], false), { put: [], used: [] }, "a partial listing says nothing");
});
