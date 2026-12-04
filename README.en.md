# TOTKmap · The Legend of Zelda: Tears of the Kingdom Interactive Map

A Simplified Chinese interactive map plus real-time player navigation for *The Legend of Zelda: Tears of the Kingdom*, featuring Sky / Surface / Depths layer switching, multi-layer overlays, completion tracking, material farming spot lookup, and live player position.

[中文](README.md) | **English**

![Online](https://img.shields.io/badge/Online-totk.yalin.site-9a7b4f)　![Releases](https://img.shields.io/badge/Releases-Latest-5f7d3f)

> **Two independent product lines, released separately**:
> the **map** (`totkmap-vX.Y.Z`) and the **navigator TOTKnavi** (`totknavi-vX.Y.Z`) are distinguished by tag prefix in Releases and can be combined freely.
> **This file does not hard-code version numbers** — always check the [Releases](https://github.com/yalincc/totkmap/releases) page for the current version, so the docs never drift from what was actually shipped.

## Quick Start

| Way | How |
|---|---|
| **Online** | Open <https://totk.yalin.site/> |
| **Local / offline** | Download the major-version `totkmap-` package from [Releases](https://github.com/yalincc/totkmap/releases) (e.g. `v2.9.0`), extract, then open `app/index.html`. Tiles / icons / data are all local — works offline. Small patches do not get a Release; opening the page online syncs incrementally to the latest |
| **Self-hosted** | Drop the whole `app/` folder at the root of any static server (Nginx / EdgeOne Pages / GitHub Pages, etc.). A static server (e.g. VS Code Live Server, `python -m http.server`) is recommended for faster tile loading |

> Progress, custom markers, and layer selections are auto-saved in browser local storage — nothing is lost when you close the page.

## Repository Layout

> **What goes into the repo**: web source and data artifacts, navigator source, public docs. Data pipelines, task sheets, process data, backups and release packages are not tracked.

```
TOTKmap/
├── app/                            ← Web map (the only folder you need to download / deploy)
│   ├── index.html                  ← Entry page
│   ├── sw.js                       ← Offline cache (Service Worker)
│   ├── assets/ css/ js/ data/      ← Icons, styles, logic, map data
│   ├── vendor/                     ← Third-party libs (Leaflet, etc.)
│   ├── tiles_obj/                  ← Three-layer tiles (Sky / Surface / Depths)
│   └── update/                     ← Online incremental update manifest (manifest.json + file hashes)
├── totknavi-rc/                    ← The single navigator mainline (Go core + Wails frontend)
│   ├── core/                       ← Positioning core: known instant-lock / pointer chain / save parsing
│   ├── frontend/                   ← UI (dual themes)
│   └── tools/release.ps1           ← Build → whitelist package → update manifest → hash self-check
├── docs/                           ← Public docs (features / release-notes guide / PC positioning manual)
├── bluemap_cai/                    ← Community blueprint assets (work in progress, not launched)
├── MAP-README.txt                  ← Readme shipped inside the offline map package
├── README.md  README.en.md         ← Chinese / English docs
├── CHANGELOG.md                    ← Version history
└── .gitignore                      ← Repository boundary definition
```

**Not tracked** (kept locally; process artifacts or rebuildable):
- `tasks/` — manual task archives and data sheets (card data already merged into `app/data/task-plan.js`)
- `tools/` — data pipeline / tile & task build scripts (generated artifacts are baked into `app/`)
- `数据校对/`, `report/`, `screen/` — proofing data, temporary reports, acceptance screenshots
- `归档/` — historical docs and backups
- `release/`, `certs/` — release packages and self-signed certificates (distributed separately)

**Removed from the repo** (as of 2026-12-04): the legacy navigator branches `totknavi/`, `totknavi-gui/`, `totknavi-pc/`, the overlay experiment `totknavi-hud/`, and the layer-injection experiment `map-overlay/`.
All navigation capability now lives in the single `totknavi-rc/` mainline; those folders remain only on disk and in git history (`git log --all -- totknavi/`) and are no longer updated here.

**Download guide** (two separate lines, combine as needed):
- Map packages ship per major version (`totkmap-vX.Y.0`); small patches are delivered through online incremental updates, so Releases never shows a patch number
- Map only → download the **`totkmap-`** package from Releases (or just use the online version)
- Desktop navigation → also download the **`totknavi-`** package, then place the map package's `app/` next to the executable
- Version-independent: a new map with an old navigator, or an old map with a new navigator, both work fine

## Real-Time Player Navigation (Optional)

The local positioning service reads in-game coordinates from the PC recompilation build or emulator memory (default port 8766); the online map then shows your position live: player dot + trail + golden guide line + distance readout, with automatic layer following and auto-clear on arrival.

**TOTKnavi (unified since v4.0.0)**: one program auto-detects the PC recompilation build, Ryujinx, and Eden — no more picking the right download for your setup.

- **Dual themes**: dark "Kingdom gold" and light "Ancient scroll" one-tap switch
- **In-game minimap overlay**: a native borderless always-on-top window over the game, square / circular, global hotkey, click-through and opacity control
- **Online incremental updates**: program and offline map data download in increments, no full package every time
- **Four sidebar pages**: live position (coords / layer / lock source), navigation target (two-way sync with the map), save progress (24 categories), settings

**Notes** (full version in the package `README.md`):
- **Extract to a pure-English path** — a path containing Chinese characters will prevent the program from running (user-confirmed)
- Start the game and stand on the overworld map before clicking "Start Positioning"
- The program only reads memory: no injection, no game modification. Add an antivirus exception if flagged.

> The navigator is a **separate product line** (`totknavi-` prefix in Releases); its version does not follow the map's. Phone mirroring needs the offline map package extracted next to the executable.

## Core Features

Full details in [docs/FEATURES.md](docs/FEATURES.md) (Chinese).

| Feature | Description |
|---|---|
| Three-layer map | Sky / Surface / Depths one-tap switching, each with its own markers, names and tiles |
| HD tiles | In-game contour-style terrain, sharp even at 1:1 pixel zoom |
| Multi-layer overlay | Five categories freely combinable, select-all / clear-all per group |
| Official location names | 1,300+ official Chinese names printed on the map, layered by zoom |
| Dragon paths | Four official ROMFS routes; solid = current layer, dashed = other layer |
| Official overworld chests | 1,299 official chests, layered display with toggle and progress |
| Save sync | Local save parsing, 24 progress categories refreshed live, MOD saves supported read-only |
| Completion panel | Exploration / Quests / Collection / Subjugation in four groups, with progress badges |
| Bilingual UI | One-tap language switch; markers show official English names |
| Material collection | 112 materials, 49,955 spots, clustered with count badges |
| Search & locate | By shrine / place / quest / item name, plus coordinate jump and search history |
| Completion & custom markers | Save-level and manual-level ticks, profiles can be created / imported / exported |
| Phone mirroring | Scan and use on the same Wi-Fi; follows the player and syncs layer selections |
| Online incremental update | Checks and updates incrementally on page load, no full re-download |

## Data Content

Measured on the current version (2026-12-04):

- **Exploration & collectibles**: 152 shrines, 15 Skyview Towers, 12 Dragon Tears, 1,000 Koroks (including 200 double-Korok spots), 147 Bubbuls, 120 Lightroots, 46 schematic slabs, 31 Old Maps, 1,299 official overworld chests
- **Places**: 10 villages, 17 stables, 4 Great Fairy Fountains, 5 temples, 2 Ancient Tech Labs, 36 chasm entrances, 197 cave entrances, 58 wells, 63 cooking pots, 33 ore deposits, 31 Zonai dispensers, 81 Addison signs
- **Material farming spots**: 6 categories (plants / mushrooms / fruits / insects / fish / ore), 112 materials, 49,955 spots
- **Location names**: 1,300+ official Chinese location names (including duplicate names with multiple coordinates, e.g. segmented rivers / mountain ranges)

## Known Limitations

- Regions are approximate attributions based on official region centers; some boundary points may deviate
- Some material spots come from community data; obscure items may keep their English names
- z7 tiles are not in the repo (hosting file-count limit); max zoom to z7 size is served by z6 tiles at 2× scale (sharpness equivalent to z6)

## Versions

The two product lines are **released independently**, distinguished by tag prefix in [Releases](https://github.com/yalincc/totkmap/releases):

| Product line | Tag prefix | Current | Form |
|---|---|---|---|
| **Web map** (main product) | `totkmap-vX.Y.Z` | see Releases | Online version <https://totk.yalin.site> auto-deploys; offline package is the full `app/` |
| **Navigator TOTKnavi** | `totknavi-vX.Y.Z` | see Releases | One program (auto-detects PC build / Ryujinx / Eden) with online incremental updates |

Full version history in [CHANGELOG.md](CHANGELOG.md); release-note style guide in [docs/RELEASE-NOTES.md](docs/RELEASE-NOTES.md).