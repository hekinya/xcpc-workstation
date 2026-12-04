<p align="center">
  <img src="./assets/brand/icon-128.png" width="96" height="96" alt="XCPC Workstation" />
</p>

<h1 align="center">XCPC Workstation</h1>

<p align="center">
  A local-first all-in-one personal XCPC workstation — unifying a multi-platform training dashboard &amp; progression system, offline standings &amp; local virtual contests (VP), offline algorithm wiki &amp; feed reader, Algorithm Snippets &amp; Team Reference Documents (TRD), open-directory problem library &amp; Typst PDF publishing, problem authoring &amp; package exchange, and a sandboxed extension ecosystem, with first-class CLI and AI Agent / MCP support.
</p>

<p align="center">
  <a href="./README.md">简体中文</a> · <strong>English</strong>
</p>

<p align="center">
  <a href="https://lihaoze123.github.io/xcpc-workstation/en/"><img src="https://img.shields.io/badge/Docs-Online%20Guide-0B6989" alt="Documentation" /></a>
  <a href="https://github.com/lihaoze123/xcpc-workstation/releases"><img src="https://img.shields.io/github/v/release/lihaoze123/xcpc-workstation?include_prereleases&label=Release&color=0B6989" alt="Release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-52525B" alt="License" /></a>
  <img src="https://img.shields.io/badge/Platform-Linux%20%7C%20Windows%20%7C%20macOS-52525B" alt="Platform" />
  <img src="https://img.shields.io/badge/QQ%20Group-1134941278-0B6989" alt="QQ Group 1134941278" />
</p>

<p align="center">
  <img src="./docs/images/training-en.png" width="100%" alt="XCPC Workstation Training Overview: cross-platform KPIs, progression summary, past-year heatmap, native difficulty distribution &amp; trend, tag breakdown, and per-OJ rating curves" />
</p>

---

## Core Workflows

### Training & Personal Progression

- **Multi-Platform Training Dashboard**: Built-in incremental sync for Codeforces and AtCoder, plus in-place official OJ extensions for Luogu, NowCoder, and QOJ with built-in desktop WebView sign-in. External submissions merge with local `training/logs.jsonl` at runtime without polluting problem files. Includes an Overview dashboard (cross-platform KPIs, past-year heatmap, platform-native difficulty distribution &amp; trailing 6-month trend, tag breakdown, per-OJ Rating curves), a Contests calendar, compact Submissions search with one-click Add to Library (automatically fetching statements and samples), and an Editorials browser.
- **Algorithm Skill Tree, Problem Sheets &amp; Achievements**: Interactive algorithm skill tree canvas deriving proficiency from historical submissions and verified snippets, with per-node and per-domain manual overrides; three-layer problem sheets (built-in, extension packs, and workspace sheets) and declarative milestone achievements with deterministic unlock-date backtracking.

<p align="center">
  <img src="./docs/images/progression-en.png" width="100%" alt="XCPC Workstation Progression View: algorithm skill tree canvas, domain progress bar, and node inspector" />
</p>

### Contest Info Hub

- **Offline Standings &amp; Local Virtual Contests (VP)**: Native parsers for RankLand (`.srk.json`), XCPCIO, and CLICS Contest API (supporting remote feeds, local imports, and compressed offline cache). Browse by contest type and season/region with spoiler-free contest pages; start a 5-hour local VP with live frozen standings, pinned team-row keyboard scoring, speed/time adjustments, post-contest unfreeze, suggested upsolve order, auto-saved notes, and one-click sync to training logs.
- **Offline Algorithm Wiki**: Install declarative knowledge packs from Extensions or mount local OI-wiki, CP-Algorithms, and personal Markdown repositories with zero copy. Pure-Rust offline rendering for KaTeX math, syntax-highlighted code, admonitions, and tabbed code blocks; millisecond full-text search, refactor-resilient personal notes, one-click Save as Snippet Draft, and bidirectional linking with the Algorithm Skill Tree.
- **Curated Directory &amp; Distraction-Free Feed Reader**: Aggregate remote/local resource directories (grid cards and compact copy-enabled tables, pinned favorites, and personal entries) alongside on-demand RSS / Atom / JSON Feed subscriptions and built-in official announcements &amp; release notes feeds. Native typography reader with math &amp; nested-list rendering, `j`/`k` keyboard navigation, per-source keyword filters, remote image blocking by default, and zero unread badges in the sidebar.

<p align="center">
  <img src="./docs/images/info-en.png" width="100%" alt="XCPC Workstation Info Hub: curated directory, feed reader, offline standings &amp; local VP, and offline algorithm wiki" />
</p>

### Algorithm Snippets &amp; Team Reference Documents (TRD)

- **Single-Source Maintenance &amp; Automated Verification**: Manage C++ snippets, mathematical notes, and verification scripts together in open `snippets/` and `trds/` directories. Automatic `#include` dependency DAG resolution, single-file C++ bundler (`xcpc bundle`), cumulative line verification hashes, and three-source automated verification (self-test, workspace problems, and on-demand cached Library Checker).
- **Print-Grade TRD Publishing**: Built-in landscape 3-column (`trd-compact`) and book (`trd-book`) templates, custom template extensions, live preview, and reversible finalization snapshots.

<p align="center">
  <img src="./docs/images/trd-en.png" width="100%" alt="XCPC Workstation Team Reference Document (TRD) Studio: chapter outline, 3-column landscape A4 live preview, and cumulative verification hashes" />
</p>

### Problem Library, Contests &amp; Publishing

- **Zero TeX Setup, Millisecond Live Preview**: Powered by a native [Typst](https://typst.app/) engine with incremental tile rendering — no multi-gigabyte TeX Live required. Ships with `olymp-classic` (aligned with `olymp.sty`), `cnoi-classic` (CCF CSP/NOI style), and `minimal` declarative presets, plus custom and plugin templates, independent editorial templates, bundled offline packages (`cetz`, `pinit`, `mannot`, `touying`), and full contest statement &amp; editorial PDF booklets.
- **Open Directory &amp; Multi-Author Git**: Plain Markdown + TOML files cleanly separated from personal cache and configuration. Features collapsible persistent groups, dynamic grouping, multi-select batch actions, and `Ctrl+K` command palette; contests assemble by live reference and freeze into self-contained read-only `snapshot/` archives.

<p align="center">
  <img src="./docs/images/studio-en.png" width="100%" alt="XCPC Workstation Publishing Studio: outline on the left, Markdown/LaTeX/Typst editor in the center, and millisecond live preview on the right" />
</p>

### Problem Authoring, Strict Verification &amp; Package Exchange

- **Full Problem Types &amp; Strict Gates**: Uses native `g++` / `clang++` with bundled `testlib.h`, 3-tier content-hash caching, and lightweight process monitoring across traditional, stdio interactive, functional interactive (`grader/`, single- and dual-process), multi-run communication, and OI subtask problems. Includes standard &amp; custom checker/validator self-tests, stress testing, ASan/UBSan checks, zero-pollution external verifier runs, and `--strict` verification gates.
- **Seamless Package Exchange**: Lossless source-only **XCPC standard packages (`.xcpc.zip`)** for sharing and handoff across workspaces; one-click Polygon single-problem or full-contest ZIP import; minimal DOMjudge and Hydro ZIP export with embedded Typst PDFs.

<p align="center">
  <img src="./docs/images/build-en.png" width="100%" alt="XCPC Workstation Problem Authoring &amp; Verification Console: test matrix, interactive &amp; subtask checks, and strict verification gates" />
</p>

### Extensions, CLI &amp; AI Agent / MCP

- **Unified Extensions &amp; Sandboxed Security**: Manage all extensions (OJ sources, info sources, knowledge packs, statement layouts, training packs, and tools) in **Settings → Extensions**, or install directly in place via **Get More** modals inside each workspace. The **Tools** space focuses cleanly on running installed offline utilities (such as CodeSnap, Graph &amp; Geometry Studio, Number Theory &amp; Bitwise Lab, String Debugger, and Complexity Estimator). Background logic runs in a Core QuickJS sandbox while interactive panels run in an isolated pure-Web `<WebView>` sandbox with Core-enforced trust gates and permission allowlists.
- **Shared Rust Core &amp; AI Agent / MCP**: Desktop app, `xcpc` CLI, and `xcpc mcp` (stdio) share a single Rust Core. `xcpc mcp` ships built-in workflow guides via MCP Resources so Claude Desktop, Cursor, or Codex can assist with problem authoring, verification, TRD curation, and training/wiki queries out of the box (with `--read-only` guard support).
- **Lightweight Native Desktop**: Native non-Electron desktop architecture with low memory footprint and fluid interactions, 9 built-in light/dark color presets, instant English / Simplified Chinese switching, `/` slash commands, floating math preview, Vim mode, and an independent diagnostics window (`Ctrl+Shift+D`) keeping the main workspace clutter-free.

---

## Download &amp; Installation

Download the latest release from [GitHub Releases](https://github.com/lihaoze123/xcpc-workstation/releases) (every desktop package bundles the `xcpc` CLI):

| Platform | Recommended Package | Notes |
| :--- | :--- | :--- |
| **Windows (x86_64)** | `xcpc-workstation-*-windows-x86_64-setup.exe` | Per-user installer (no admin required, optional PATH setup, in-app auto-update) |
| **Windows (x86_64)** | `xcpc-workstation-*-windows-x86_64.zip` | Portable archive (desktop app + `xcpc.exe`) |
| **macOS (Apple Silicon)** | `xcpc-workstation-*-macos-aarch64.dmg` / `.tar.gz` | Drag-to-install disk image (`.app` bundles `xcpc` CLI); `.tar.gz` supports in-app auto-update |
| **Debian / Ubuntu** | `xcpc-workstation_*_amd64.deb` | `sudo apt install ./xcpc-workstation_*_amd64.deb` |
| **Arch Linux** | `xcpc-workstation-*-x86_64.pkg.tar.zst` | `sudo pacman -U xcpc-workstation-*-x86_64.pkg.tar.zst` |
| **Linux Generic** | `xcpc-workstation-*-linux-x86_64.AppImage` / `.tar.gz` | Make AppImage executable and run; `.tar.gz` supports in-app auto-update |
| **Headless CLI / MCP** | `xcpc-cli-*-{linux,windows,macos}-*.{tar.gz,zip}` | Standalone `xcpc` binary for servers, CI, and AI Agent environments |

> **Linux Runtime Dependencies**: The desktop app uses native GTK4 + WebKitGTK 6.0. `.deb` and `.pkg.tar.zst` declare these automatically; for AppImage or `.tar.gz`, make sure `gtk4` and `webkitgtk-6.0` are installed.

---

## Quickstart

### Desktop App

1. Launch **XCPC Workstation** and click **New Workspace** to pick your starting path:
   - **Training**: Create a personal workspace and jump straight into the **Training** space to connect OJ accounts, explore the skill tree and sheets, or open the **Info** space for local VP, offline wiki, and feeds.
   - **Authoring &amp; Publishing**: Choose your default statement layout and click **Create from Example** to unpack the bundled example workspace and try live PDF preview, TRD publishing, and strict problem verification.
2. Press `Ctrl+K` (`⌘+K` on macOS) to open the command palette (type `>` for actions, or `oi:` / `cp:` / `skill:` for wiki and skills), and `Ctrl+/` for all keyboard shortcuts.

### Command Line (CLI)

```bash
# Sync OJ training data and inspect progression
xcpc sync
xcpc -w ./my-xcpc training progression

# Search offline wiki and list cached contest standings
xcpc info wiki search "segment tree"
xcpc info board list

# Unpack the bundled example workspace (--with-skills installs official AI skills)
xcpc init --example --lang en ./my-xcpc

# Build contest statement and editorial PDFs (written to my-xcpc/build/)
xcpc -w ./my-xcpc build contest welcome-round
xcpc -w ./my-xcpc build contest welcome-round --editorial

# Strictly verify a problem package and export XCPC / Hydro / DOMjudge packages
xcpc -w ./my-xcpc package build interval-sum --strict
xcpc -w ./my-xcpc export xcpc contest welcome-round
xcpc -w ./my-xcpc export domjudge contest welcome-round
```

---

## AI Agent / MCP Integration

Add the following configuration to Claude Desktop, Cursor, Codex, or any stdio MCP client (or copy it directly from **Settings → Workspace** in the desktop app):

```json
{
  "mcpServers": {
    "xcpc-workstation": {
      "command": "xcpc",
      "args": ["-w", "/path/to/your/workspace", "mcp"]
    }
  }
}
```

- Append `"--read-only"` to `args` to restrict the Agent to read-only inspection, review, and analysis.
- `xcpc mcp` serves built-in guides for statement format, `problem.toml`, authoring workflows, and contest templates via MCP Resources. For deeper step-by-step workflows, install the official skills via `xcpc init --with-skills` ([`xcpc-problem-creator`](./skills/xcpc-problem-creator/SKILL.md), [`xcpc-trd-curator`](./skills/xcpc-trd-curator/SKILL.md), [`xcpc-plugin-creator`](./skills/xcpc-plugin-creator/SKILL.md)).

---

## Extension Ecosystem

Browse and install official extensions from [`xcpc-plugins`](https://github.com/lihaoze123/xcpc-plugins) — including OJ sources (Luogu, NowCoder, QOJ), offline knowledge packs, info &amp; standings sources, layout templates, training packs, and interactive tools — directly in **Settings → Extensions** or via in-place **Get More** dialogs, or build your own with the CLI:

```bash
xcpc plugin init ./my-tool --template ui
xcpc plugin link ./my-tool
xcpc plugin check ./my-tool
```

See the [Online Plugin Guide](https://lihaoze123.github.io/xcpc-workstation/en/plugins/) and [`docs/plugin-development.md`](./docs/plugin-development.md) for the manifest schema, `@xcpc-workstation/plugin-sdk` API, and security model.

---

## Fonts &amp; CJK Notes

Release binaries bundle **Latin Modern** (body, math, monospace) and **JetBrains Mono** (code blocks) so PDFs compile out of the box, with automatic fallback to system fonts for CJK characters.

For exact visual parity with the Chinese `olymp.sty` (`ctex` `fontset=founder`) reference layout, place the FounderType (`方正书宋 / 黑体 / 楷体 / 仿宋`) font files in a `fonts/` directory next to the executable or point `XCPC_FONT_DIRS` to them. See the [Fonts Guide](https://lihaoze123.github.io/xcpc-workstation/en/getting-started/fonts/).

---

## Documentation &amp; Changelog

- **Online User &amp; Developer Guide**: [https://lihaoze123.github.io/xcpc-workstation/en/](https://lihaoze123.github.io/xcpc-workstation/en/)
- **Release History**: See [`CHANGELOG.md`](./CHANGELOG.md)
- **Internal Architecture &amp; Specs**: See [`docs/`](./docs/README.md)

<details>
<summary><strong>Building from Source &amp; Testing (Nix Flake)</strong></summary>

The repository pins the Rust toolchain, NSH, `sccache`, and reference fonts via Nix Flake:

```bash
# Enter the development shell
nix develop

# Launch the desktop app with the example workspace
cd apps/desktop && XCPC_WORKSPACE=../../examples/workspace nsh dev

# Run full checks and regression tests
cargo fmt --all -- --check
cargo clippy --workspace --exclude xcpc-desktop --all-targets -- -D warnings
cargo test --workspace --exclude xcpc-desktop
scripts/olymp-regress.sh
cd apps/desktop && nsh check && nsh test

# Package release artifacts locally (UPX off by default; pass --upx to enable)
scripts/package.sh --target linux
```

</details>

---

## Community &amp; Feedback

- **QQ User Group**: `1134941278`
- **Issues &amp; Feature Requests**: Open a [GitHub Issue](https://github.com/lihaoze123/xcpc-workstation/issues) (use **Settings → About → Copy Diagnostic Info** in the desktop app to attach environment details).

## Acknowledgments &amp; License

- Default statement layout inspired by [`olymp.sty`](https://github.com/GassaFM/olymp.sty/), CNOI preset inspired by [`Wallbreaker5th/fuzzy-cnoi-statement`](https://github.com/Wallbreaker5th/fuzzy-cnoi-statement), and judging primitives inspired by [`testlib.h`](https://github.com/MikeMirzayanov/testlib).
- Built-in problem sheet `builtin:sfoi-luogu` is adapted from [`SFOI-Team/luogu-problem-list`](https://github.com/SFOI-Team/luogu-problem-list) maintained by **StudyingFather** ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) / [SATA](https://github.com/zTrix/sata-license)).
- Powered by [Typst](https://typst.app/), [NSH](https://github.com/longbridge/nsh), and [MiTeX](https://github.com/mitex-rs/mitex), with offline fallback packages [CeTZ](https://github.com/cetz-package/cetz) (LGPL-3.0), [oxifmt](https://github.com/PgBiel/typst-oxifmt), [Pinit](https://github.com/OrangeX4/typst-pinit), [Mannot](https://github.com/y-nakagami/mannot), and [Tiptoe](https://github.com/Mc-Zen/tiptoe).
- Licensed under the [Apache License 2.0](./LICENSE).
