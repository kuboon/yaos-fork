import { test } from "node:test";
import assert from "node:assert/strict";
import { VirtualClock } from "../../sim/clock";
import { SimDevice } from "../../sim/device";
import { SimNet } from "../../sim/net";

test("a local rename awaiting publication keeps the same document bound across reconciliation passes", async () => {
	const clock = new VirtualClock();
	clock.onError = (error) => { throw error; };
	const net = new SimNet(clock);
	const a = new SimDevice({ name: "A", clock, net });
	a.vault.userWrite("old.md", "one\ntwo\n");
	void a.start();
	await clock.advance(5_000);
	const view = a.workspace.openFile("old.md");
	assert.ok(view);
	await clock.advance(500);
	a.setOnline(false);
	const before = a.vrt!.stats.retargets;
	assert.ok(a.vault.userRename("old.md", "new.md"));
	await clock.advance(5_000);
	assert.equal(a.vrt!.stats.retargets, before, "an observed own rename is not a stray view");
	assert.equal(a.runtime.bindings.slotState(view.viewId), "bound");
	assert.equal(view.getText(), "one\ntwo\n");
	a.crashApp();
});

test("stray detection follows observed rename ancestry before the synced record moves", async () => {
	const { VaultRuntime } = await import("./vaultRuntime");
	const pathKey = (path: string) => path;
	const synced = { docId: "doc", path: "old.md", pathKey: "old.md" };
	const bound = { docId: "doc", path: "new.md" };
	const calls: unknown[] = [];
	const remote = { docId: "doc", path: "new.md", pathKey: "new.md", state: "live", body: null };
	const runtime = {
		port: { view: () => ({ remote: new Map([["doc", remote]]), remoteByPathKey: new Map([["new.md", "doc"]]) }) },
		engine: { bound: { byId: new Map([["doc", bound]]) } },
		rec: { ctx: { synced: () => synced, store: { synced: new Map([["doc", synced]]) },
			renames: [{ from: "old.md", to: "new.md", atMs: 1 }], local: new Map([["new.md", {}]]), pk: pathKey } },
		strayViews: new Map(), diag: () => {}, retarget: (...args: unknown[]) => calls.push(args),
		sched: { request: () => {} },
	};
	const detect = Reflect.get(VaultRuntime.prototype, "retargetStrayViews") as (this: typeof runtime, passEnd: boolean) => void;
	detect.call(runtime, true);
	detect.call(runtime, true);
	assert.deepEqual(calls, [], "repeated passes must not mistake this doc's own rename for another file");
	// Publication consumed the rename, but the bound doc still retains its old synced disk base.
	runtime.rec.ctx.renames.length = 0;
	detect.call(runtime, true);
	detect.call(runtime, true);
	assert.deepEqual(calls, [], "openDoc still resolves this path to the same doc after publication");
	// A genuinely unrelated destination still reopens after two stable passes.
	bound.path = "other.md";
	detect.call(runtime, true);
	detect.call(runtime, true);
	assert.deepEqual(calls, [["doc", null, true]]);
});

test("views of a deleted doc this device no longer tracks re-open by path at a pass end", async () => {
	// Soak seed 975178225: a rejected mass remote delete dropped the open note's record (the file kept, a new doc);
	// a peer's new doc took the path. The views stayed bound to the dead doc, so the host refused every merge of the
	// new doc into the file and each pass wrote another conflict copy.
	const { VaultRuntime } = await import("./vaultRuntime");
	const remote = new Map([["dead", { docId: "dead", path: "n.md", pathKey: "n.md", state: "deleted", body: null }]]);
	const pending = new Set<string>();
	const calls: unknown[] = [];
	const runtime = {
		port: { view: () => ({ remote, remoteByPathKey: new Map(), docsWithPendingBody: pending, restoreDuty: new Set() }) },
		engine: { bound: { byId: new Map([["dead", { docId: "dead", path: "n.md" }]]) } },
		rec: { ctx: { synced: () => undefined, store: { synced: new Map() }, renames: [], local: new Map(), pk: (p: string) => p } },
		strayViews: new Map(), diag: () => {}, retarget: (...args: unknown[]) => calls.push(args),
		sched: { request: () => {} },
	};
	const detect = Reflect.get(VaultRuntime.prototype, "retargetStrayViews") as (this: typeof runtime, passEnd: boolean) => void;
	detect.call(runtime, false);
	assert.deepEqual(calls, [], "only at a pass end");
	pending.add("dead");
	detect.call(runtime, true);
	assert.deepEqual(calls, [], "own edits not sent yet: the doc keeps its restore duty");
	pending.clear();
	remote.set("dead", { docId: "dead", path: "n.md", pathKey: "n.md", state: "live", body: null });
	detect.call(runtime, true);
	assert.deepEqual(calls, [], "a live doc's views wait for its record");
	remote.set("dead", { docId: "dead", path: "n.md", pathKey: "n.md", state: "deleted", body: null });
	detect.call(runtime, true);
	assert.deepEqual(calls, [["dead", null]]);
});

test("the engine hears of the renames so far before a view's openDoc: its path may be one a batched rename freed (sweep seed 413589178)", async () => {
	const clock = new VirtualClock();
	clock.onError = (error) => { throw error; };
	const a = new SimDevice({ name: "A", clock, net: new SimNet(clock) });
	a.vault.userWrite("n0.md", "zero\n");
	a.vault.userWrite("n5.md", "five\n");
	void a.start();
	await clock.advance(5_000);
	const view = a.workspace.openFile("n0.md");
	assert.ok(view);
	await clock.advance(1_000);
	const { engine } = a.runtime;
	const sent: string[] = [];
	const post = engine.post.bind(engine);
	const request = engine.request.bind(engine);
	engine.post = (m, ...rest) => {
		if (m.t === "vaultEvents") sent.push(...m.events.flatMap((e) => (e.t === "rename" ? [`${e.from}>${e.to}`] : [])));
		return post(m, ...rest);
	};
	engine.request = (m, ...rest) => {
		if (m.t === "openDoc") sent.push(`open ${m.path}`);
		return request(m, ...rest);
	};
	assert.ok(a.vault.userRename("n5.md", "n2.md"));
	await clock.advance(34); // delivered to the host, still in its batch
	assert.ok(a.vault.userRename("n0.md", "n5.md"));
	await clock.advance(20_000);
	assert.deepEqual(sent.slice(0, 2), ["n5.md>n2.md", "open n5.md"]);
	assert.deepEqual([view.path, view.getText(), a.vault.textOf("n2.md")], ["n5.md", "zero\n", "five\n"]);
	a.crashApp();
});

test("the engine's own rename moves the bound doc's path at once, before its vault event (sweep seed 216001613)", async () => {
	const { World } = await import("../reconcile/testkit/world");
	const w = new World();
	w.vault.userWrite("a.md", "one");
	await w.boot();
	await w.sync();
	const moved: string[] = [];
	Object.assign(w.r.ctx.deps, { onDiskRenamed: (from: string, to: string) => moved.push(`${from}>${to}`) });
	const { ctx } = w.r;
	const rd = await ctx.read("a.md" as never, 1_000);
	assert.ok(rd.ok);
	const rename = (from: string, to: string) => ctx.exec({ t: "rename", area: "vault", from, to, precondition: { t: "any" }, docId: null, purpose: "remote-move" } as never);
	await rename("missing.md", "x.md");
	assert.deepEqual(moved, [], "a refused rename moved nothing");
	await rename("a.md", "b.md");
	assert.deepEqual(moved, ["a.md>b.md"]);
});
