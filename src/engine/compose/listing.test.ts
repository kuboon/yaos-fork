/** foldEvents: the listing a runtime started now would get from the host (listing.ts). */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { VaultEvent, VaultStat } from "../../ports/vault";
import { foldEvents } from "./listing";

const stat = (path: string, size: number): VaultStat => ({ path, size, mtimeMs: size, ctimeMs: 0 });

test("foldEvents: creates, modifies, deletes and renames applied in order; case-only renames keep one file", () => {
	const events: VaultEvent[] = [
		{ t: "modify", path: "a.md", stat: stat("a.md", 2) },
		{ t: "delete", path: "b.md" },
		{ t: "create", path: "d.md", stat: null },
		{ t: "rename", from: "c.md", to: "e.md", stat: stat("e.md", 1) },
		{ t: "create", path: "c.md", stat: stat("c.md", 9) },
		{ t: "rename", from: "x.md", to: "X.md", stat: stat("X.md", 1) },
	];
	const out = foldEvents(["a.md", "b.md", "c.md", "x.md"].map((p) => ({ stat: stat(p, 1) })), events);
	assert.deepEqual(out.map((o) => `${o.stat.path}:${o.stat.size}`).sort(), ["X.md:1", "a.md:2", "c.md:9", "d.md:0", "e.md:1"]);
});
