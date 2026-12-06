# Contributing to Definition Explorer

## Setup

You need Node 24 and pnpm 10. On Nix, `nix develop` provides both, plus a Chromium for the browser tests (it sets `CHROME_PATH`). You don't need Ruby: the gem is built by COSMOS itself.

```sh
nix develop
pnpm install --frozen-lockfile
```

Without Nix, install Node and pnpm, and run `npx playwright install chromium` once for the browser tests.

## Commands

| Command             | What it does                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------- |
| `pnpm dev`          | the tool against a mock COSMOS API: http://localhost:5173/tools/defexplorer/                |
| `pnpm check`        | lint, formatting, unit tests, and that `prebuilt.sha256` matches the sources (CI runs this) |
| `pnpm format`       | apply prettier and eslint fixes                                                             |
| `pnpm test`         | unit tests (vitest)                                                                         |
| `pnpm test:e2e`     | browser tests against the harness (Playwright)                                              |
| `pnpm test:perf`    | the 100,000-item performance test; depends on the machine, so it isn't in CI                |
| `pnpm build`        | build `tools/defexplorer` and write `prebuilt.sha256`                                       |
| `pnpm serve`        | rebuild on change for a live COSMOS (see below)                                             |
| `pnpm store-image`  | regenerate `public/store_img.png`, the OpenC3 Store cover, from the harness                 |
| `pnpm quirks <dir>` | generate the QUIRKS test plugin (see Tests)                                                 |

### The harness

`pnpm dev` runs the unchanged `src/` code. `vite.standalone.config.js` only swaps the `@openc3/*` imports for small stand-ins in `dev/shims/`: a mock `OpenC3Api` serving `tests/fixtures/demo.js`, a `TopBar`, and a Core-like `OpenC3Auth`. In the browser console, `window.__defexplorerMock` exposes `calls`, `bumpTarget()` and `addTarget()`. URL options:

| Option                  | Effect                                             |
| ----------------------- | -------------------------------------------------- |
| `?stress=1`             | adds the 500-packet, 100,000-item `STRESS` target  |
| `?denied=INST2,EXAMPLE` | simulates Enterprise role denial for those targets |
| `?fail=INST2`           | that target's telemetry requests get no response   |
| `?bad=INST`             | adds a telemetry packet that can't be read         |
| `?latency=200`          | simulated API latency per call in ms (default 40)  |

### Against a live COSMOS

`pnpm serve` rebuilds on change and serves `tools/defexplorer/main.js` on port 2999. Point COSMOS at it with its import-map override for `@openc3/tool-defexplorer`, as in the [custom tools guide](https://docs.openc3.com/docs/guides/custom-tools).

## Building the gem

COSMOS packages the gem with its own Ruby, so it matches the COSMOS version you run. COSMOS has no Node, so the built tool (`tools/`) is committed to git.

```sh
pnpm build                                                # after any change to src/, package.json, pnpm-lock.yaml or vite.config.js
/path/to/cosmos/openc3.sh cli rake build VERSION=X.Y.Z    # openc3-cosmos-tool-defexplorer-X.Y.Z.gem
/path/to/cosmos/openc3.sh cli load openc3-cosmos-tool-defexplorer-X.Y.Z.gem   # install or upgrade
```

- `prebuilt.sha256` is a fingerprint of the sources `tools/` was built from. `pnpm build` writes it (`scripts/stamp.mjs`). `rake build` refuses to package a `tools/` that is older than the sources, so a gem never ships stale code. The Node and Ruby (`Rakefile`) fingerprints must stay identical.
- `openc3.sh cli` uses the COSMOS image tag from your `.env` / `.env.local` (`OPENC3_TAG`). It needs a terminal; from a script, wrap it: `script -qec "openc3.sh cli rake build VERSION=X.Y.Z" /dev/null`.
- Without Node, build `tools/` in Docker: `docker run --rm -u $(id -u):$(id -g) -e HOME=/tmp -e CI=1 -v "$PWD":/w -w /w node:24-slim sh -c 'npx -y pnpm@10 install --frozen-lockfile && npx -y pnpm@10 run build'`.

## Releasing

1. Update `version` in `package.json` (shown in the tool), run `pnpm build`, and commit `tools/`, `prebuilt.sha256` and the change. CI fails if `tools/` doesn't match the sources.
2. Merge to `main`.
3. Build the gem from that commit with `openc3.sh cli rake build VERSION=X.Y.Z`.
4. `gh release create vX.Y.Z openc3-cosmos-tool-defexplorer-X.Y.Z.gem --target <commit> --title "Definition Explorer X.Y.Z"`.
5. For the [OpenC3 Store](https://store.openc3.com/help/guidelines): upload the same gem with **Update** on the plugin's card. The name, title and access type must stay the same across versions. The store text, keywords and cover image are in the gemspec metadata.

## How it works

```
DefExplorer.vue ──► DefinitionStore (services/loader.js) ──► DefinitionApi (services/api.js) ──► COSMOS JSON-RPC
     │                     │  normalize (defs.js), check (lint.js), 4 targets at a time
     │                     ▼
     └─search──► index client (services/searchClient.js)
                        │  postMessage, definitions sent in ~2,500-item slices
                        ▼
                 workers/indexer.js ► IndexBackend (services/indexBackend.js)
                        ├─ SearchEngine: one MiniSearch index per target (services/search.js)
                        └─ DefinitionCache: IndexedDB, key scope|user|target (services/cache.js)
```

- **Loading:** `get_target_names`, then per target `get_target` for a version stamp (`id`, the SHA256 of the target files, plus `updated_at` and `plugin`). If the stamp matches the cache, the target is restored from IndexedDB. Otherwise `get_all_cmd_names` / `get_all_tlm_names` (hidden packets included) show how big each half is. A half with up to 40 packets comes from one `get_all_cmds` / `get_all_tlm`. A bigger one is fetched with `get_cmd` / `get_tlm` per packet, at most 8 in flight, normalized as each arrives. The definitions are then checked, handed to the worker to index and cache, and shown in the tree.
- **Rechecks:** on window focus or tab visibility, at most once a minute, every stamp is compared and only changed targets reload. **Refresh** clears the cache.
- **Search:** in the worker. Prefix matching on every term, with names split on `_`. Fuzzy matching (edit distance 1, terms of 5+ characters) runs only when fewer than 10 hits are found. Ranking is tiered: exact name, name prefix (shortest first), name part, then description, units and states.
- **Cache and logout:** keyed by scope, user and target. Other users' entries are purged when the tool opens. COSMOS has no logout hook for tools: while the tool is open it wraps `OpenC3Auth.clearTokens()` (logout and session expiry) to delete the cache first, and also deletes it on `pagehide` once the token is gone. A logout in another tab clears it through the `storage` event. A different login opening the tool also wipes it (`services/session.js`). The cache opens IndexedDB only while it reads or writes, so nothing blocks that delete, and it never recreates a database deleted under it.
- **Load errors:** `services/problems.js` turns each failure into a reason, the failed step, the time taken, the packet if known, and the raw error, shown from the status bar.

### Rules the code relies on

- **`src/services/defs.js` is the only file that knows COSMOS's JSON key names.** If COSMOS changes a key, fix it there, and add a captured response that shows it.
- **Read-only.** `DefinitionApi` (`services/api.js`) allows only `get_*` definition methods and throws on anything else. The unit and e2e tests check that nothing else is ever called.
- **Items stay in COSMOS order** (`Packet#as_json`: by bit offset, items placed from the end after the rest, derived items last), the same as Packet Viewer. Nothing re-sorts them; the table's Offset sort uses that order.
- **Bump `CACHE_VERSION` (`services/cache.js`)** when the normalized model, the index options or a check in `lint.js` changes. Their results are cached with the definitions.
- **`OpenC3Auth` is a global `let`** in COSMOS's `auth.js`, not `window.OpenC3Auth`. Use `openc3Auth()` from `services/api.js`.
- **Checks in `lint.js` mirror COSMOS where it has a rule.** The overlap check follows `Packet#check_bit_offsets`, order included.
- **Nothing long-running on the main thread.** Normalizing and checking yield every ~12 ms; indexing runs in the worker. `pnpm test:perf` flags any task over 200 ms.

### Files

| Path                                                                       | What                                                                   |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `src/tools/defexplorer/DefExplorer.vue`                                    | layout, top bar, filters, keyboard, status bar                         |
| `src/components/`                                                          | `DefTree`, `ResultsList`, `PacketView`, `LayoutMap`, `DetailPane`, ... |
| `src/services/defs.js`                                                     | COSMOS packet JSON → tool model                                        |
| `src/services/loader.js`                                                   | loading, stamps, rechecks, deep-link fetch                             |
| `src/services/lint.js`                                                     | definition problems                                                    |
| `src/services/layout.js`, `icd.js`                                         | layout map geometry; CSV / Markdown export                             |
| `src/services/search.js`, `indexBackend.js`, `searchClient.js`, `workers/` | search index, worker, slice transfer                                   |
| `src/services/cache.js`, `session.js`                                      | IndexedDB cache, per-login wipe                                        |
| `src/services/snippets.js`, `format.js`, `ui.js`                           | script snippets, display formatting, small UI helpers                  |
| `src/services/api.js`, `problems.js`                                       | read-only API wrapper, load error explanations                         |
| `dev/`                                                                     | the standalone harness and its shims                                   |
| `scripts/`                                                                 | build stamp, store image                                               |
| `tests/unit/`, `tests/e2e/`                                                | vitest; Playwright (functional and perf)                               |
| `tests/fixtures/demo.js`, `tests/fixtures/captured/`                       | hand-built demo targets; real COSMOS responses per version             |
| `tests/quirks/`, `tests/stress/`                                           | QUIRKS plugin generator and capture script; synthetic stress target    |

## Tests

- **Unit** (`tests/unit/`): the model, search, checks, layout, export, cache and loader, including the per-packet loading paths, logout wipe and limits on concurrent requests.
- **E2E** (`tests/e2e/defexplorer.spec.js`): the acceptance criteria against the harness. Playwright builds and serves the harness itself.
- **Perf** (`tests/e2e/perf.spec.js`, `pnpm test:perf`): the 100,000-item stress target. It checks time to the first tree, search time, and that no main-thread task exceeds 200 ms, including the response parsing the real client does. The total-load budget (6 s) depends on the machine.
- **Captured responses** (`tests/unit/captured.spec.js`): real API output for the QUIRKS target from COSMOS 7.4.1 and 7.6.0, so a change in how COSMOS serializes definitions fails a test. To add a version:
  1. Generate and install QUIRKS (626 packets, about 65,600 items, many awkward definitions): `pnpm quirks quirks-plugin`, then build and load it as its header describes.
  2. `docker exec -i <project>-openc3-cosmos-cmd-tlm-api-1 ruby - QUIRKS < tests/quirks/capture.rb > tests/fixtures/captured/quirks_<version>.json`. The output matches the HTTP API byte for byte (checked on 7.4.1).
  3. Add the version to `VERSIONS` in `tests/unit/captured.spec.js`.

## Performance notes

- **Measured on COSMOS 7.4.1** with QUIRKS (626 packets, 65,600 items; 21 MB from one `get_all_tlm`) plus 11 smaller targets, cold load in Chrome. Fetching per packet took it from 7.9–8.0 s with a 1.2 s freeze to 4.6–6.4 s with no task over 150 ms. For that target, `get_all_tlm` took 2.6–3.3 s on the server; the same packets with 8 requests in flight took 1.2–1.8 s. Reopening from the cache takes about 1 s.
- **Why per packet:** `OpenC3Api` parses each response with `lossless-json` on the main thread, in one step the tool can't split. Parsing in a worker would bypass the shared client (tokens, errors, BigInt-safe parsing). Small responses avoid the freeze without that.
- **Trade-off:** each packet costs a round trip, and over plain HTTP the browser opens at most 6 connections. The harness's 40 ms per call shows it: the stress target takes about 5 s rather than 3.7 s, but without an 844 ms freeze. `PER_PACKET_MIN` and `PACKET_REQUESTS` in `services/loader.js` control this.
- **Other costs:** the definition checks add about 0.3 s on 100,000 items, in time slices. The layout map draws the 4,000-item packet in about 150 ms. Exporting 59,000 items to CSV pauses the page for about 0.4 s.

## Design decisions

These depart from the original design document:

- `services/index.js` became `search.js`, `indexBackend.js` and `searchClient.js`. The IndexedDB cache runs inside the worker with the index, so a 100,000-item target never needs one big structured clone on the page.
- With **Both** selected, the tree adds a Commands / Telemetry level under each target.
- `wait_check()` compares with the first state for items with states and `''` for strings, and otherwise uses `> 0`.
- `cmd()` snippets leave out ID parameters and the target's `IGNORE_PARAMETER`s, but always include `REQUIRED` ones, as Command Sender does. Snippet strings escape `\` and `"`.
- Clicking a packet leaves search mode, because the centre pane shows the packet.
- With an empty search box, any active filter lists everything that matches it, in tree order.
- Version history in COSMOS 7.6 is Enterprise only (scripts, dashboards, and target files a plugin upgrade replaced). A definition diff on Core would have to keep the previous definitions itself.
