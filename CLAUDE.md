# YAOS fork: rules for agents

This repository (`kuboon/yaos-fork`) is a fork of `kavinsood/yaos`.

- The default branch is `client-remake`.
- The upstream `yaos3` branch (the YAOS 3.0.0 rewrite) is merged in from time to time.
- The fork's own work:
  - `mcp/`: a remote MCP server on a Cloudflare Worker (see `mcp/README.md`).
  - Fixes for failures found by the deterministic sim.
  - The sim CI: `.github/workflows/ci.yml` and the nightly `.github/workflows/sim-soak.yml`.

## Upstream documents

These upstream files describe the upstream owner's process, not this fork's:

- `docs/REAL-APP-*.md`, `docs/FINITE-SUITE*`, `docs/handoff/`
- the native Obsidian harness, `e2e/obsidian/`

They run real Obsidian on that owner's Linux bench, which this fork does not have. Their status notes, stop orders and "push to `kavinsood/yaos-real-app`" instructions are the upstream owner's. They do not apply here.

Read them for design background and for what a real-app failure looked like. `docs/architecture.md`, `docs/sync-contract.md` and `docs/client-remake/` describe the system itself.

## Git

- Work on a branch and open a pull request into `client-remake`.
- Merge only when the repository owner asks.
- Never push to any `kavinsood/*` repository.
- To take in upstream work, fetch `https://github.com/kavinsood/yaos.git yaos3` and merge it in its own PR.
  - Resolve conflicts by keeping both sides' intent.
  - Then run the full checks below: textual merges can still conflict in meaning.

## Before pushing

Run what CI runs for the parts you touched:

| CI job | Commands |
| --- | --- |
| build | `npm run build` (includes the plugin smoke test), `npm run typecheck:tests`, `npm run guard:no-any`, `npm run guard:no-tracked-generated-artifacts`, `npm run test:ci`, `npm --prefix server run typecheck` |
| client | `npm run typecheck:client`, `npm run lint`, `npm run check:deps`, `npm run guard:no-real-time`, `npm run test:client` |
| mcp | `npm --prefix mcp run typecheck`, `npm --prefix mcp test`, `npm --prefix mcp run check:deploy` |
| sim | `npm run test:sim`, sharded with `YAOS_SIM_SHARD=i/n` |

Known local-only failures, which pass on CI's Node 24:

- On Node 22: the WebCrypto tests `webCryptoSuite1.keys` and `cryptoProbe`.
- In this container: the `streams-relay` checkpoint case of `test:ci`.

Confirm a failure on `client-remake` before calling it pre-existing.

## Rules

- Never weaken a check, and never skip, disable or quarantine a test.
- The guards are part of the code:
  - `guard:no-any`: no `any`, no `as unknown as`, no `@ts-ignore`. Use a narrowing check, or `@ts-expect-error` with a comment saying why.
  - `guard:no-real-time`: no real clock, timers or randomness in `src/core`, `src/engine` or `src/protocol`.
  - `check:deps`
- Upstream code that breaks a guard is fixed here, not exempted.
- Data loss is never parked. Find the root cause, fix it, and add a regression test.
- No backcompat shims; delete dead code.
- Never `npm ci` through a symlinked `node_modules`.

## The sim

`src/sim` is a deterministic multi-device simulator: a virtual clock, a seeded random, fault injection and a hostile device.

Commands:

- `npm run test:sim` runs the fixed seeds and the slow regression plans.
  - `YAOS_SIM_FIRST` / `YAOS_SIM_SEEDS` choose other seeds.
  - `YAOS_SIM_SHARD` splits the run.
- `npm run sim:soak -- --minutes N --master-seed S` runs random seeds under random profiles until the time runs out.
- `npm run sim:replay -- <file>.json` replays a failure file. Add `--full` for the unminimized plan.

The nightly soak workflow runs a soak on every core and a 1000-seed sweep of the CI matrices. It runs only when something the sim exercises changed since the last successful night.

Each failure appears in three places:

- the `[pN]` log lines
- the job summary
- the `sim-failures-<run id>` artifact

The minimized failure JSON is also printed in the log between `sim-failure begin` and `sim-failure end` lines, so it can be replayed without the artifact.

Every sim fix lands with two things (see `src/sim/regressions/README.md`):

1. A focused test of the mechanism.
2. The minimized plan in `src/sim/regressions/`, under `slow/` if it takes more than about 10 s. The plan must fail with the fix reverted.

A sim pass does not prove a fix in real Obsidian. Say what was and was not verified.
