# Definition Explorer: COSMOS tool plugin

A read-only COSMOS tool for browsing and searching every command and telemetry definition: targets, packets, items, parameters, states, limits, conversions and bit layout. You don't need to open the target `cmd_tlm/*.txt` files. It also copies ready-to-run script snippets.

This is the **phase 1** implementation of *Design: COSMOS Definition Explorer Plugin* (Dec 2, 2026). It is front-end only and reads the parsed definitions through the existing COSMOS JSON-RPC API, so it needs no backend.

Target platform: **COSMOS 7.x** (built and checked against the 7.6 source and the `tool_vue` generator template: Vue 3.5, Vuetify 3.13, `@openc3/js-common` / `@openc3/vue-common` 7.6.0). Run against COSMOS Core 7.4.1 and 7.6.0; `tests/fixtures/captured/` has real responses from both.

---

## Quick start (laptop)

Prerequisites: Node 20+ and pnpm (`npm i -g pnpm`, or use npm). The gem is built by COSMOS itself (see "Build the gem yourself"), so you don't need Ruby.

On Nix, `nix develop` gives Node 24, pnpm 10 and a Chromium for the e2e tests (`flake.nix`; it sets `CHROME_PATH`).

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
| `?bad=INST` | adds a telemetry packet that can't be read |
| `?latency=200` | simulated API latency in ms (default 40) |

The harness runs the **unchanged** `src/` code. `vite.standalone.config.js` only swaps the `@openc3/*` imports for small shims in `dev/shims/`: a mock `OpenC3Api` serving `tests/fixtures/demo.js`, a `TopBar` and `prependBasePath`. `window.__defexplorerMock` exposes the mock in the browser console (`calls`, `bumpTarget()`, `addTarget()`).

## Install into COSMOS

**Easiest: use the ready-made gem.** Download `openc3-cosmos-tool-defexplorer-0.1.6.gem` from the [Releases page](https://github.com/alexpopester/openc3-cosmos-tool-defexplorer/releases) and upload it in **Admin Console → Plugins**. The tool appears in the nav as **Definition Explorer** at `/tools/defexplorer`.

### Build the gem yourself

In the project folder, run this with the path to your COSMOS `openc3.sh`:

```sh
/path/to/cosmos/openc3.sh cli rake build VERSION=0.1.6
```

You don't need Node. COSMOS's container doesn't have it, so this packages the built copy kept in `tools/`.

**After changing `src/`, `package.json`, `pnpm-lock.yaml` or `vite.config.js`**, rebuild `tools/` with Node first. Otherwise the command above stops, so it never packages old code. Node only builds `tools/`; the gem is still packaged by COSMOS's own Ruby:

```sh
nix develop -c sh -c 'pnpm install --frozen-lockfile && pnpm build'   # or plain pnpm, without Nix
/path/to/cosmos/openc3.sh cli rake stamp
/path/to/cosmos/openc3.sh cli rake build VERSION=0.1.6
```

`openc3.sh cli` uses the image tag from your COSMOS `.env` / `.env.local` (`OPENC3_TAG`), so the gem is built by the COSMOS version you run. It needs a terminal; from a script, wrap it: `script -qec "openc3.sh cli rake build VERSION=0.1.6" /dev/null`. `/path/to/cosmos/openc3.sh cli load openc3-cosmos-tool-defexplorer-0.1.6.gem` installs or upgrades it without the Admin Console.

With only Docker:

```sh
docker run --rm -u $(id -u):$(id -g) -e HOME=/tmp -e CI=1 -v "$PWD":/w -w /w node:24-slim \
  sh -c 'npx -y pnpm@10 install --frozen-lockfile && npx -y pnpm@10 run build'
/path/to/cosmos/openc3.sh cli rake stamp
/path/to/cosmos/openc3.sh cli rake build VERSION=0.1.6
```

Then commit `tools/` and `prebuilt.sha256`.

The gem bundles outside code. Its licenses, including the OpenC3 Builder's License, are in `THIRD_PARTY_LICENSES.md`.

To develop against a live COSMOS, run `pnpm serve`, which rebuilds on change and serves `tools/defexplorer/main.js` on port 2999. Then point COSMOS at it with its import-map override for `@openc3/tool-defexplorer`, the same flow as the COSMOS custom-tools guide (https://docs.openc3.com/docs/guides/custom-tools).

## Captured COSMOS responses

`tests/fixtures/demo.js` was built by hand from the COSMOS 7.6 source. `tests/fixtures/captured/` holds real responses, so a change in how COSMOS serializes definitions shows up as a failing test (`tests/unit/captured.spec.js`):

1. Generate and install the QUIRKS target (626 packets, about 65,600 items, many awkward definitions): see the header of `tests/quirks/gen_quirks.mjs`.
2. Capture what the API returns for it, byte for byte (checked against HTTP on 7.4.1):
   ```sh
   docker exec -i cosmos-openc3-cosmos-cmd-tlm-api-1 ruby - QUIRKS < tests/quirks/capture.rb \
     > tests/fixtures/captured/quirks_<version>.json
   ```
3. Add the version to `VERSIONS` in `tests/unit/captured.spec.js`. If a key differs, fix it in **`src/services/defs.js`**, the only file that knows COSMOS key names.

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

- **Loading:** `get_target_names`, then per target (4 in parallel) `get_target` for the version stamp (`id` = SHA256 of the target files, plus `updated_at` and `plugin`). If the stamp matches the cache, the target is restored from IndexedDB. Otherwise `get_all_cmd_names` / `get_all_tlm_names` (hidden packets included) say how big each half is. A half with up to 40 packets comes from one `get_all_cmds` / `get_all_tlm`; a bigger one is fetched with `get_cmd` / `get_tlm` per packet, at most 8 requests in flight across all targets, and each packet is normalized as it arrives. One `get_all_tlm` for a large target is a single response that `OpenC3Api` parses in one long main-thread task; small responses aren't. The definitions are then handed to the worker, which builds the index and writes the cache. The tree shows targets as they arrive.
- **Rechecks:** on window focus or tab visibility, at most once a minute, every stamp is compared and only changed targets reload. Added and removed targets are picked up too. **Refresh** clears the cache.
- **Search:** runs in the worker. It does prefix matching on every term, and names are split on `_` (`VOLTAGE` finds `BATT_VOLTAGE`). Fuzzy matching (edit distance 1, terms of 5+ characters) runs only when exact and prefix matching find fewer than 10 hits. A pasted `TARGET PACKET ITEM` is an exact lookup. Ranking is tiered: exact name, then name prefix (shortest first, so `TEMP1` comes before `TEMP1HIGH`), then a name part, then description, units and states. Packets are indexed too.
- **Read-only:** `DefinitionApi` only exposes `get_target_names`, `get_target`, `get_all_tlm`, `get_all_cmds`, `get_tlm`, `get_cmd`, `get_all_tlm_names` and `get_all_cmd_names`, and throws on anything else. The e2e suite checks that no other method is ever called.
- **Load errors:** click **failed to load: show why** in the status bar, or the red icon in the tree. `services/problems.js` turns each failure into a reason, the failed step, the time taken, the packet or item if known, and the raw error, which can be copied.
- **Deep links:** `/tools/defexplorer/<cmd|tlm>/<TARGET>/<PACKET>/<ITEM>`. If the target hasn't loaded yet, the packet is fetched directly with `get_tlm` or `get_cmd`.
- **Definition problems** (`services/lint.js`): things COSMOS accepts, or only writes to its install log, that cause trouble in integration. Shown in the tree (icon), the packet header, the table, the item detail and the layout map; the status bar counts errors and warnings, and **Has problems** filters to them.
  - errors: two packets with the same ID values (one is never identified), a STRING/BLOCK default longer than its field (COSMOS 7.6 rejects this at install, 7.4.1 accepted it and `cmd()` then failed), a default outside MINIMUM..MAXIMUM, a VARIABLE_BIT_SIZE length item that isn't in the packet
  - warnings: overlaps without OVERLAP (the same check and order as COSMOS's install warning), a packet whose ID items are a superset of another's, telemetry with no ID items while other packets in the target have them, MINIMUM/MAXIMUM that the bit size can't hold, states sharing a value
  - notes (shown on request): unused bits between items, items with no description
  - The results are cached with the definitions: bump `CACHE_VERSION` when a check changes.
- **Layout map** (Table / Layout in the packet header, `services/layout.js`): 32 bits a row from bit 0 = MSB of byte 0, overlapping items in separate lanes, unused bits hatched, items placed from the end and derived items in their own sections, long blocks collapsed to one row. Click an item to open it.
- **ICD export** (Export in the packet header, `services/icd.js`): the packet, or every command or telemetry packet of the target, as CSV (UTF-8 with BOM, formula-safe) or Markdown, one row per item: layout, type, units, conversion, states, limits, range, default, ID value, description, problems.

### File map

| Path | What |
|---|---|
| `src/tools/defexplorer/DefExplorer.vue` | three-pane layout, top bar, filters, keyboard, status bar |
| `src/components/` | `DefTree` (virtualized), `ResultsList`, `PacketView`, `LayoutMap`, `DetailPane`, `LimitsBand`, `CopyButton`, `CmdCopy` |
| `src/services/lint.js`, `layout.js`, `icd.js` | definition problems, layout map geometry, CSV / Markdown export |
| `src/services/defs.js` | packet JSON → tool model (the only file with COSMOS key names) |
| `src/services/search.js` | index documents, tokenizer, ranking, filters |
| `src/services/indexBackend.js`, `workers/indexer.js`, `services/searchClient.js` | worker side: index + cache, slice transfer |
| `src/services/cache.js` | IndexedDB wrapper, memory fallback |
| `src/services/loader.js` | load orchestration, stamps, rechecks, deep-link fetch |
| `src/services/snippets.js`, `format.js` | `tlm()`, `wait_check()`, `cmd()` snippets, polynomial equations, display formatting |
| `tests/unit/` | 188 vitest tests |
| `tests/e2e/` | Playwright: acceptance criteria and perf |
| `tests/fixtures/demo.js` | INST / INST2 / EXAMPLE fixtures in `as_json` shape |
| `tests/stress/` | stress target generator, `bench.js` (node benchmark of each phase) |
| `tests/quirks/` | QUIRKS plugin generator (a large, awkward target for a real COSMOS) and `capture.rb` |
| `tests/fixtures/captured/` | real COSMOS API responses for QUIRKS, per COSMOS version |

## Phase 1 acceptance criteria: status

All of these were checked against the **standalone harness with the mock API**. Items marked ⚠ still need a run on a real COSMOS install.

| Criterion | Status |
|---|---|
| Every target, packet and item in the Demo appears in the tree (cmd and tlm) | ✅ e2e, against the hand-built Demo fixtures ⚠ |
| `TEMP` returns every TEMP item in INST and INST2, names ranked above description-only matches | ✅ unit + e2e |
| Detail pane shows states, every limits set and the polynomial equation | ✅ e2e ⚠ compare against your real `.txt` |
| Copied `cmd()` / `tlm()` snippets run unchanged in Script Runner | ✅ run in Script Runner on COSMOS 7.4.1 for every QUIRKS command (through `build_cmd`, which parses the same string as `cmd()` but sends nothing) and for awkward item names ⚠ `build_cmd` itself can't return a command with a binary (`BLOCK`) value on 7.4.1: a COSMOS limitation, `cmd()` parses the same string |
| A deep link opened in a new tab lands on the same item | ✅ e2e (including names like `P</5\|\>`) |
| A plugin update refreshes that target within a minute of window focus | ✅ e2e (with a simulated stamp change) |
| Stress: tree < 2 s, index < 5 s, search < 100 ms, no UI freeze > 200 ms | ✅ in the harness (see numbers below) ❌ **with the real COSMOS client**: first tree 3.9 s and a 1.0 s UI freeze (see Known gaps) |
| On Enterprise, a user without access to a target doesn't see it | ✅ e2e (with a simulated auth error) ⚠ |
| No write API is ever called | ✅ unit + e2e call logging |

**Measured in the harness** (headless Chrome, cloud VM, 100,500 items): tree first paint 0.8 s, full load and index 4.4–4.8 s, search median 14–73 ms across the test queries, longest UI-thread task caused by the tool 52–84 ms. Reopening from cache takes 1.4 s with no long tasks. `node tests/stress/bench.js` breaks down each phase.

## Known gaps and risks

- **Captured data covers a Ruby target on COSMOS Core 7.4.1 only** (see "Captured COSMOS responses"). Python targets, which name conversion classes differently, and Enterprise are not captured yet. `shortClassName()` already handles the `::`, `.` and `#<…>` forms.
- **Large targets (was: the page freezes while a very large target is fetched).** `OpenC3Api` parses each response with `lossless-json` on the main thread, in one step the tool can't split up. Measured on COSMOS 7.4.1 with its real API client and one mocked 100,000-item target (about 38 MB of JSON): first tree 3.9 s (target 2 s), full load 3.9 s, longest freeze 1.0 s (limit 200 ms). Searches took 27–61 ms. The page works normally afterwards, and reopening from the cache skips this parse. A real 4,406-item, 15-target install loaded in about 0.6 s. The harness can't show this because it mocks `OpenC3Api`.
  - **Decision (2026-12-03): leave it for now.** Having the worker fetch and parse `get_all_*` would bypass the shared client the design calls for. The tool would then have to handle login tokens, errors and BigInt-safe parsing itself, and COSMOS updates could break it.
  - **Revisit if** someone needs a target far larger than that install's, and raise it with OpenC3 before phase 2. Measure any worker fix: passing the parsed data back to the page can also freeze it.
  - **2026-12-05: big halves are now fetched packet by packet** through the same `OpenC3Api` client (see Loading), which keeps every response small. Measured on COSMOS 7.4.1 with a real 626-packet, 65,600-item target (`QUIRKS`, 21 MB from `get_all_tlm`) plus 11 smaller targets, cold load in Chrome: before 7.9–8.0 s with a 1.2 s freeze; after 4.6–6.4 s, longest task 134–146 ms. For that target `get_all_tlm` took 2.6–3.3 s on the server, the same packets with 8 `get_tlm` in flight 1.2–1.8 s.
  - **Trade-off:** every packet costs a round trip. Over plain HTTP the browser opens at most 6 connections to COSMOS, so on a high-latency link a 500-packet half can take longer than one `get_all_tlm`. The harness models this with 40 ms per call: its 500-packet STRESS target now loads in 5.1 s instead of 3.7 s (the e2e perf budget is 5 s), but the freeze `OpenC3Api` would add (844 ms there) is gone. `PER_PACKET_MIN` and `PACKET_REQUESTS` in `services/loader.js` set the behaviour. The harness timings depend on the machine: with COSMOS 7.6 running on the same laptop, 0.1.6 took 6.2 s and 0.2.0 6.4–6.7 s (the definition checks add about 0.3 s, run in slices), so the 6 s total budget can fail for reasons outside the tool; the freeze limits held in every run.
- **Username for the cache key** comes from `OpenC3Auth.user().preferred_username` (the same source Script Runner uses). COSMOS's `auth.js` declares `OpenC3Auth` with `let`, so it is not `window.OpenC3Auth`; before 0.1.6 the tool read `window.OpenC3Auth` and always used `anonymous`. Verify the username on Enterprise. Other users' cache entries are purged when the tool opens.
- **Logout wipes the cache.** COSMOS has no logout hook for tools. While the tool is open it wraps `OpenC3Auth.clearTokens()` (called by logout and when a session expires) to delete the cache first, and also deletes it on `pagehide` once the token is gone; a logout in another tab clears it through the `storage` event. A different login opening the tool also wipes it (`services/session.js`). The cache only holds IndexedDB open while it reads or writes, so nothing blocks that delete. Verify on Enterprise, whose login flow differs.
- **Worker:** inlined as a blob URL. If a CSP blocks `blob:` workers, the tool falls back to main-thread search and says so in the status bar.
- **Search worst cases:** a term in every one of 100k descriptions (for example "sensor" in the stress target) takes about 150 ms in the worker. The UI stays responsive, but it is above the 100 ms target. Queries under 2 characters don't search.
- **Bundle size:** importing `TopBar` from `@openc3/vue-common/components` pulls in the whole components barrel (about 1.3 MB). This is the same pattern the built-in tools use. A deep import would shrink it if that matters.
- **Phase 2:** the layout map, ICD export and definition problems are done. Cross-references, version diff and source links are not. For a version diff: COSMOS 7.6's Version History is Enterprise only (saved scripts and dashboards, and the target files a plugin upgrade replaced); Core 7.6 keeps no definition history, so the tool would have to keep the previous definitions itself (the cache already holds them until a stamp changes).
- **Whole-target export** of a 59,000-item target (QUIRKS telemetry, 7.6 MB of CSV) holds the page for about 0.4 s once.

## Deviations from the design doc

- `services/index.js` became `services/search.js`, plus `indexBackend.js` and `searchClient.js`. The IndexedDB cache runs inside the worker (with the index), so a 100k-item target never needs one big structured clone on the UI thread.
- With **Both** selected, the tree adds a Commands / Telemetry level under each target.
- `wait_check()` uses the first state (`== 'CONNECTED'`) for items with states, and `== ''` for strings. Otherwise it uses `> 0` as the design specifies.
- `cmd()` snippets leave out ID parameters and the target's `IGNORE_PARAMETER`s (CCSDS headers and the like), but always include `REQUIRED` ones. This matches what Command Sender shows.
- Clicking a packet in the tree or a packet search result leaves search mode, because the center pane shows the packet.
- With an empty search box, any active filter lists everything that matches it ("show me all hazardous commands"), in tree order.
- Items are always in COSMOS's own order (`Packet#as_json`: by bit offset, items placed from the end after the rest, derived items last), the same as the tree and Packet Viewer. Sorting the packet table by Offset sorts by that layout order, and a column sort is cleared when another packet opens.
