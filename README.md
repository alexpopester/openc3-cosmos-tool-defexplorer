# Definition Explorer: COSMOS tool plugin

A read-only COSMOS tool for browsing and searching every command and telemetry definition: targets, packets, items, parameters, states, limits, conversions and bit layout. You don't need to open the target `cmd_tlm/*.txt` files. It also copies ready-to-run script snippets.

This is the **phase 1** implementation of *Design: COSMOS Definition Explorer Plugin* (Dec 2, 2026). It is front-end only and reads the parsed definitions through the existing COSMOS JSON-RPC API, so it needs no backend.

Target platform: **COSMOS 7.x** (built and checked against the 7.6 source and the `tool_vue` generator template: Vue 3.5, Vuetify 3.13, `@openc3/js-common` / `@openc3/vue-common` 7.6.0).

---

## Quick start (laptop)

Prerequisites: Node 20+ and pnpm (`npm i -g pnpm`, or use npm). Ruby is only needed to build the gem.

```sh
pnpm install
pnpm dev            # standalone harness with a mock COSMOS API
                    # -> http://localhost:5173/tools/defexplorer/
pnpm test           # unit tests (vitest)
pnpm test:e2e       # e2e + perf (Playwright). First: npx playwright install chromium
                    #   or point at an installed Chrome: CHROME_PATH=/path/to/chrome pnpm test:e2e
```

Harness URL options:

| Option | Effect |
|---|---|
| `?stress=1` | adds the 500-packet / 100,000-item `STRESS` target |
| `?denied=INST2,EXAMPLE` | simulates Enterprise role denial for those targets |
| `?fail=INST2` | that target's telemetry request gets no response |
| `?bad=INST` | adds a malformed telemetry item to that target |
| `?latency=200` | simulated API latency in ms (default 40) |

The harness runs the **unchanged** `src/` code. `vite.standalone.config.js` only swaps the `@openc3/*` imports for small shims in `dev/shims/`: a mock `OpenC3Api` serving `tests/fixtures/demo.js`, a `TopBar` and `prependBasePath`. `window.__defexplorerMock` exposes the mock in the browser console (`calls`, `bumpTarget()`, `addTarget()`).

## Install into COSMOS

**Easiest: use the ready-made gem.** Download `openc3-cosmos-tool-defexplorer-0.1.4.gem` from the [Releases page](https://github.com/alexpopester/openc3-cosmos-tool-defexplorer/releases) and upload it in **Admin Console → Plugins**. The tool appears in the nav as **Definition Explorer** at `/tools/defexplorer`.

### Build the gem yourself

In the project folder, run this with the path to your COSMOS `openc3.sh`:

```sh
/path/to/cosmos/openc3.sh cli rake build VERSION=0.1.4
```

You don't need Node. COSMOS's container doesn't have it, so this packages the built copy kept in `tools/`.

**After changing `src/`, `package.json`, `pnpm-lock.yaml` or `vite.config.js`**, rebuild `tools/` with Node first. Otherwise the command above stops, so it never packages old code. With Node, pnpm and Ruby:

```sh
pnpm install
rake build VERSION=0.1.4      # builds tools/ and the gem
```

With only Docker:

```sh
docker run --rm -u $(id -u):$(id -g) -e HOME=/tmp -e CI=1 -v "$PWD":/w -w /w node:24-slim \
  sh -c 'npx -y pnpm@10 install --frozen-lockfile && npx -y pnpm@10 run build'
/path/to/cosmos/openc3.sh cli rake stamp
/path/to/cosmos/openc3.sh cli rake build VERSION=0.1.4
```

Then commit `tools/` and `prebuilt.sha256`.

The gem bundles outside code. Its licenses, including the OpenC3 Builder's License, are in `THIRD_PARTY_LICENSES.md`.

To develop against a live COSMOS, run `pnpm serve`, which rebuilds on change and serves `tools/defexplorer/main.js` on port 2999. Then point COSMOS at it with its import-map override for `@openc3/tool-defexplorer`, the same flow as the COSMOS custom-tools guide (https://docs.openc3.com/docs/guides/custom-tools).

## Do this first on a real install

The fixtures were **built by hand from the COSMOS 7.6 source** (`Packet#as_json`, `PacketItem#as_json`, `Conversion#as_json`). They were not captured from a running system. The design doc says to log a real response first, so do that:

1. Open COSMOS in the browser, open DevTools → Console, and run:
   ```js
   const call = async (method, params) => (await (await fetch('/openc3-api/api', {
     method: 'POST',
     headers: { 'Content-Type': 'application/json-rpc', Authorization: localStorage.openc3Token },
     body: JSON.stringify({ jsonrpc: '2.0', method, params, id: 1, keyword_params: { scope: window.openc3Scope || 'DEFAULT' } }),
   })).json()).result
   copy(JSON.stringify({ target: await call('get_target', ['INST']), tlm: await call('get_all_tlm', ['INST']), cmd: await call('get_all_cmds', ['INST']) }))
   ```
   (Run it soon after the page loads. On Enterprise the token expires quickly.)
2. Paste the result into `tests/fixtures/captured_INST.json`. Add a test that runs it through `normalizeTarget()` and checks a few fields (copy the patterns in `tests/unit/defs.spec.js`).
3. If a key differs, fix it in **`src/services/defs.js`**. It is the only file that knows COSMOS key names.

## How it works

```
DefExplorer.vue ──► DefinitionStore (services/loader.js) ──► DefinitionApi (services/api.js) ──► COSMOS JSON-RPC
     │                     │  normalize (services/defs.js), 4 targets at a time, chunked
     │                     ▼
     └─search──► index client (services/searchClient.js)
                        │  postMessage, definitions sent in ~2,500-item slices
                        ▼
                 workers/indexer.js ► IndexBackend (services/indexBackend.js)
                        ├─ SearchEngine: one MiniSearch index per target (services/search.js)
                        └─ DefinitionCache: IndexedDB, key scope|user|target (services/cache.js)
```

- **Loading:** `get_target_names`, then per target (4 in parallel) `get_target` for the version stamp (`id` = SHA256 of the target files, plus `updated_at` and `plugin`). If the stamp matches the cache, the target is restored from IndexedDB. Otherwise `get_all_cmds` and `get_all_tlm` run, the definitions are normalized and handed to the worker, which builds the index and writes the cache. The tree shows targets as they arrive.
- **Rechecks:** on window focus or tab visibility, at most once a minute, every stamp is compared and only changed targets reload. Added and removed targets are picked up too. **Refresh** clears the cache.
- **Search:** runs in the worker. It does prefix matching on every term, and names are split on `_` (`VOLTAGE` finds `BATT_VOLTAGE`). Fuzzy matching (edit distance 1, terms of 5+ characters) runs only when exact and prefix matching find fewer than 10 hits. A pasted `TARGET PACKET ITEM` is an exact lookup. Ranking is tiered: exact name, then name prefix (shortest first, so `TEMP1` comes before `TEMP1HIGH`), then a name part, then description, units and states. Packets are indexed too.
- **Read-only:** `DefinitionApi` only exposes `get_target_names`, `get_target`, `get_all_tlm`, `get_all_cmds`, `get_tlm` and `get_cmd`, and throws on anything else. The e2e suite checks that no other method is ever called.
- **Load errors:** click **failed to load: show why** in the status bar, or the red icon in the tree. `services/problems.js` turns each failure into a reason, the failed step, the time taken, the packet or item if known, and the raw error, which can be copied.
- **Deep links:** `/tools/defexplorer/<cmd|tlm>/<TARGET>/<PACKET>/<ITEM>`. If the target hasn't loaded yet, the packet is fetched directly with `get_tlm` or `get_cmd`.

### File map

| Path | What |
|---|---|
| `src/tools/defexplorer/DefExplorer.vue` | three-pane layout, top bar, filters, keyboard, status bar |
| `src/components/` | `DefTree` (virtualized), `ResultsList`, `PacketView`, `DetailPane`, `LimitsBand`, `CopyButton`, `CmdCopy` |
| `src/services/defs.js` | packet JSON → tool model (the only file with COSMOS key names) |
| `src/services/search.js` | index documents, tokenizer, ranking, filters |
| `src/services/indexBackend.js`, `workers/indexer.js`, `services/searchClient.js` | worker side: index + cache, slice transfer |
| `src/services/cache.js` | IndexedDB wrapper, memory fallback |
| `src/services/loader.js` | load orchestration, stamps, rechecks, deep-link fetch |
| `src/services/snippets.js`, `format.js` | `tlm()`, `wait_check()`, `cmd()` snippets, polynomial equations, display formatting |
| `tests/unit/` | 120 vitest tests |
| `tests/e2e/` | Playwright: acceptance criteria and perf |
| `tests/fixtures/demo.js` | INST / INST2 / EXAMPLE fixtures in `as_json` shape |
| `tests/stress/` | stress target generator, `bench.js` (node benchmark of each phase) |

## Phase 1 acceptance criteria: status

All of these were checked against the **standalone harness with the mock API**. Items marked ⚠ still need a run on a real COSMOS install.

| Criterion | Status |
|---|---|
| Every target, packet and item in the Demo appears in the tree (cmd and tlm) | ✅ e2e, against the hand-built Demo fixtures ⚠ |
| `TEMP` returns every TEMP item in INST and INST2, names ranked above description-only matches | ✅ unit + e2e |
| Detail pane shows states, every limits set and the polynomial equation | ✅ e2e ⚠ compare against your real `.txt` |
| Copied `cmd()` / `tlm()` snippets run unchanged in Script Runner | ✅ snippet format unit-tested ⚠ **not yet run in Script Runner** |
| A deep link opened in a new tab lands on the same item | ✅ e2e (including names like `P</5\|\>`) |
| A plugin update refreshes that target within a minute of window focus | ✅ e2e (with a simulated stamp change) |
| Stress: tree < 2 s, index < 5 s, search < 100 ms, no UI freeze > 200 ms | ✅ in the harness (see numbers below) ❌ **with the real COSMOS client**: first tree 3.9 s and a 1.0 s UI freeze (see Known gaps) |
| On Enterprise, a user without access to a target doesn't see it | ✅ e2e (with a simulated auth error) ⚠ |
| No write API is ever called | ✅ unit + e2e call logging |

**Measured in the harness** (headless Chrome, cloud VM, 100,500 items): tree first paint 0.8 s, full load and index 4.4–4.8 s, search median 14–73 ms across the test queries, longest UI-thread task caused by the tool 52–84 ms. Reopening from cache takes 1.4 s with no long tasks. `node tests/stress/bench.js` breaks down each phase.

## Known gaps and risks

- **Fixtures are not captured data** (see "Do this first"). In particular, check how `limits.response` serializes (the fixtures assume Ruby `#<Class:0x…>`), how binary `default`s look, and how Python targets name conversion classes. `shortClassName()` already handles the `::`, `.` and `#<…>` forms.
- **Known issue: the page freezes while a very large target is fetched.** `OpenC3Api` parses each response with `lossless-json` on the main thread, in one step the tool can't split up. Measured on COSMOS 7.4.1 with its real API client and one mocked 100,000-item target (about 38 MB of JSON): first tree 3.9 s (target 2 s), full load 3.9 s, longest freeze 1.0 s (limit 200 ms). Searches took 27–61 ms. The page works normally afterwards, and reopening from the cache skips this parse. A real 4,406-item, 15-target install loaded in about 0.6 s. The harness can't show this because it mocks `OpenC3Api`.
  - **Decision (2026-12-03): leave it for now.** Having the worker fetch and parse `get_all_*` would bypass the shared client the design calls for. The tool would then have to handle login tokens, errors and BigInt-safe parsing itself, and COSMOS updates could break it.
  - **Revisit if** someone needs a target far larger than that install's, and raise it with OpenC3 before phase 2. Measure any worker fix: passing the parsed data back to the page can also freeze it.
- **Username for the cache key** comes from `window.OpenC3Auth.user().preferred_username` (the same source Script Runner uses). Verify this on Enterprise. Other users' cache entries are purged when the tool opens. COSMOS has no logout hook for tools, so `services/session.js` wipes the cache when a different login opens the tool, and on logout while the tool is open.
- **Worker:** inlined as a blob URL. If a CSP blocks `blob:` workers, the tool falls back to main-thread search and says so in the status bar.
- **Search worst cases:** a term in every one of 100k descriptions (for example "sensor" in the stress target) takes about 150 ms in the worker. The UI stays responsive, but it is above the 100 ms target. Queries under 2 characters don't search.
- **Bundle size:** importing `TopBar` from `@openc3/vue-common/components` pulls in the whole components barrel (about 1.3 MB). This is the same pattern the built-in tools use. A deep import would shrink it if that matters.
- **Phase 2** (layout map, cross-references, version diff, source links, ICD export) has not been started. `normalizePacket` keeps `overlap`, `parentItem` and the variable-size fields the layout map will need.

## Deviations from the design doc

- `services/index.js` became `services/search.js`, plus `indexBackend.js` and `searchClient.js`. The IndexedDB cache runs inside the worker (with the index), so a 100k-item target never needs one big structured clone on the UI thread.
- With **Both** selected, the tree adds a Commands / Telemetry level under each target.
- `wait_check()` uses the first state (`== 'CONNECTED'`) for items with states, and `== ''` for strings. Otherwise it uses `> 0` as the design specifies.
- `cmd()` snippets leave out ID parameters and the target's `IGNORE_PARAMETER`s (CCSDS headers and the like), but always include `REQUIRED` ones. This matches what Command Sender shows.
- Clicking a packet in the tree or a packet search result leaves search mode, because the center pane shows the packet.
- With an empty search box, any active filter lists everything that matches it ("show me all hazardous commands").
