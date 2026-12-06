# Definition Explorer

A read-only COSMOS tool for browsing, searching and checking every command and telemetry definition, without opening the target `cmd_tlm` files.

![Definition Explorer: a packet's bit layout next to an item's details](public/store_img.png)

## Features

- **Browse and search** every target, packet, item and parameter. Search covers names, descriptions, units and states, ranks exact names first, and takes a pasted `TARGET PACKET ITEM` as an exact lookup. Filter by limits, states, conversions, derived, hazardous, data type or problems.
- **Full definitions:** layout, data type, byte order, units, format, states, every limits set, polynomial and segmented conversions as equations, and command ranges and defaults.
- **Bit layout map:** switch a packet between **Table** and **Layout** to see its bits 32 to a row. Overlapping items are drawn in separate lanes and unused bits are hatched.
- **Definition problems:** definitions COSMOS accepts, or only writes to its install log, that cause trouble in integration. Examples are packets with the same ID values, items that overlap without `OVERLAP`, and defaults that don't fit their field or range. The status bar counts them and **Has problems** lists them.
- **ICD export:** save a packet, or every command or telemetry packet of a target, as CSV or Markdown.
- **Script snippets:** copy `tlm()`, `wait_check()` and `cmd()` lines that run as they are in Script Runner, and links to any packet or item.
- **Fast on large targets:** tested with a 626-packet, 65,600-item target. Definitions are cached in the browser per user and reload only when a plugin changes.

## Install

Download `openc3-cosmos-tool-defexplorer-X.Y.Z.gem` from the [Releases page](https://github.com/alexpopester/openc3-cosmos-tool-defexplorer/releases), then upload it in **Admin Console → Plugins**. Or install from the command line:

```sh
/path/to/cosmos/openc3.sh cli load openc3-cosmos-tool-defexplorer-X.Y.Z.gem
```

It appears in the navigation as **Definition Explorer** (`/tools/defexplorer`).

## Usage

- Type in the search box (`/` focuses it). Use the arrow keys to move, **Enter** to open and **Esc** to clear.
- Open a packet from the tree to see its items in COSMOS order, the same as Packet Viewer. Click an item for its full definition.
- **Table / Layout** in the packet header switches views. **Export** saves CSV or Markdown.
- **Copy** buttons give paths, script snippets and links. Links (`/tools/defexplorer/<cmd|tlm>/<TARGET>/<PACKET>/<ITEM>`) open straight to that definition.
- **Refresh** (↻) reloads every definition. Otherwise a changed plugin is picked up the next time you come back to the tab, at most once a minute.

## Compatibility

Tested on **COSMOS Core 7.4.1 and 7.6.0**.

> **Not yet tested on COSMOS Enterprise.** Two things are unverified there: the per-user browser cache, which is cleared on logout, and hiding targets a role can't read. Please report what you see.

The tool only reads definitions: it calls nothing but the COSMOS `get_*` definition APIs.

## Known issues

- **High-latency connections:** big targets are fetched one packet at a time, which avoids a long page freeze but costs a round trip per packet. Over a slow link to COSMOS the first load can take longer than it would in one request.
- **Python targets** haven't been checked yet. Conversion class names may display less tidily.
- **Exporting every packet of a very large target** (about 60,000 items) pauses the page for about half a second.
- **Searching for a word that appears in almost every description** of a 100,000-item target takes about 150 ms.
- If a site's security policy blocks web workers, search runs on the page instead, and the status bar says so.

## Contributing

Issues and pull requests are welcome. Setup, architecture, tests, and how to build and release are in [CONTRIBUTING.md](CONTRIBUTING.md). In short:

```sh
nix develop                       # or install Node 24 and pnpm 10 yourself
pnpm install
pnpm dev                          # the tool with mock data: http://localhost:5173/tools/defexplorer/
pnpm check                        # lint, formatting, unit tests
pnpm build                        # rebuild tools/; commit it with your change
/path/to/cosmos/openc3.sh cli rake build VERSION=X.Y.Z   # the gem, built by COSMOS
```

## License

MIT, see [LICENSE.md](LICENSE.md). The gem bundles third-party code, including OpenC3 libraries under the OpenC3 Builder's License; see [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
