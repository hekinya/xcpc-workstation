<p align="center">
  <img src="./assets/brand/icon-128.png" width="96" height="96" alt="XCPC Workstation" />
</p>

<h1 align="center">XCPC Workstation</h1>

<p align="center">
  A local-first personal XCPC workstation — unifying an open-directory problem library, problem authoring & strict verification, Polygon / DOMjudge / Hydro package exchange, live-reference contest assembly, Typst PDF publishing, Algorithm Snippets & Team Reference Documents (TRD), a multi-platform training dashboard & progression system (skill tree, problem sheets, achievements), and a hybrid sandboxed plugin ecosystem, with first-class AI Agent / MCP support.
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
  <img src="./docs/images/studio-en.png" width="100%" alt="XCPC Workstation Publishing Studio: outline on the left, Markdown/LaTeX/Typst editor in the center, and millisecond live olymp-classic preview on the right" />
</p>

---

## Key Features

- **Zero TeX Installation, Millisecond Live Preview**: Powered by a native [Typst](https://typst.app/) engine with incremental tile rasterization — no multi-gigabyte TeX Live required. Ships with `olymp-classic` (aligned with `olymp.sty`), `cnoi-classic` (CCF CSP/NOI style), and `minimal` declarative presets, plus declarative Typst template plugins, independent editorial templates (`editorial-template`), full contest booklets with covers and problem lists, optional odd-page problem starts, multi-page sample tables, and A4/slide editorials, with bundled offline `cetz`, `pinit`, `mannot`, and `touying:0.8.0` packages and `templates/preamble.typ` macros.
- **Problem Authoring & Strict Verification (Traditional / stdio Interactive / Functional Grader / Multi-Run Communication / OI Subtasks)**: Uses native `g++` / `clang++` with bundled `testlib.h`, 3-tier content-hash caching (compile / generate / run), and lightweight process monitoring:
  - **Traditional**: Built-in standard checker family (`wcmp`/`ncmp`/`fcmp`/`lcmp`/`rcmp4`/`rcmp6`/`rcmp9`/`yesno`/`nyesno`) & custom `checker.cpp` (with self-tests), `validator.cpp` with self-tests, declarative `[[test]]` generators, and stress testing (`stress`);
  - **stdio Interactive & Multi-Run Communication (`runs = N`)**: Dual-pipe proxy capturing bounded bidirectional transcripts (`→` / `←`), distinguishing CPU `TLE` from flush-deadlock `ILE`, supporting direct interactor verdicts or 2-stage `checker` judging and cumulative multi-run CPU limits;
  - **Functional Interactive (`grader/`)**: Zero new required `problem.toml` fields, orthogonal to `interactor.cpp`, `runs`, and `[[subtask]]` for both single-process and dual-process functional interactive/communication problems; isolates headers via `-I grader/`, auto-links stress tests, ASan/UBSan checks, and external verifier runs, and enforces `sample_grader.cpp` compilation under `--strict`;
  - **OI Subtasks & Partial Scoring (`[[subtask]]`)**: `min` (bundled) and `sum` scoring, DAG `depends`, `testlib.h` `quitp` partial ratios, automatic `validator --group <id>` validation, and per-solution `score` / `subtasks` expectations;
  - **Dual-Mode Gate & Static/Dynamic Separation**: Fast subset debugging in dev mode, strict `--strict` verification enforcing self-tests, full validation, and reference time margins; `xcpc check`, finalization, and export verify hashes without silently re-running test data.
- **Polygon / DOMjudge / Hydro Package Exchange**: Import single-problem or full-contest Polygon ZIPs (converting LaTeX statements to Markdown and preserving `interactor`, `run-count`, and `groups` subtasks); export minimal DOMjudge and Hydro ZIP packages (stripping internal solutions/generators, embedding Typst-compiled PDFs, with native interactive, functional grader & attachments, and Hydro subtask `config.yaml` support).
- **Scalable Problem Library, Live-Reference Contests & Multi-Author Git**: Plain Markdown + TOML files in an open directory cleanly separated from personal preferences and `.xcpc/` cache. Includes a collapsible persistent group sidebar, dynamic view grouping, multi-select batch actions (add to contest, regroup, batch strict verify, batch export), and an anchored `Ctrl+K` command palette with `>` action search; contests assemble by live reference with full-booklet PDF preview, and finalization archives sources, active templates, and both PDFs into a read-only `snapshot/`.
- **Algorithm Snippets & Team Reference Documents (TRD)**: Open-directory `snippets/` and `trds/` unifying code, mathematical notes, and verification scripts. Features automatic `#include` dependency DAG resolution, a single-file C++ bundler (`xcpc bundle`), cumulative line verification hashes, three-source automated verification (self-test / workspace problem / on-demand cached Library Checker), `trd-compact` (landscape 3-column) and `trd-book` templates, and reversible finalization snapshots.
- **Multi-Platform Training Dashboard & Progression (Skill Tree, Problem Sheets, Achievements)**: Built-in incremental sync for Codeforces and AtCoder plus one-click official `oj_source` plugins for Luogu, NowCoder, and QOJ (with built-in desktop WebView web sign-in and platform-native difficulty scales), merging external submissions with local `training/logs.jsonl` at runtime without polluting problem files.
  - **Dashboard Views**: Panoramic Overview (cross-platform core KPIs, progression summary band, past-year adaptive heatmap, native difficulty bands & trailing 6-month median/P25–P75 trend, cross-platform tag breakdown, per-OJ Rating tabs & curves), Contests calendar, compact Submissions search with one-click Add to Library (automatically fetching statements and samples), and Editorials browser;
  - **Progression System**: Built-in 10-domain, 110-node **Algorithm Skill Tree** (unified 0–100 proficiency model, single lit/proficient standard, per-node & per-domain overrides), **three-layer Problem Sheets** (built-in StudyingFather SFOI Luogu sheet + declarative `training_pack` plugin sheets + editable workspace `training/sheets/*.toml`), and **43 declarative Milestone Achievements** (27 metric primitives with deterministic ascending-timestamp date backtracking).
- **Hybrid Sandboxed Plugin Ecosystem & Unified Tools Space**: Runs OJ sync and headless utilities in a Core QuickJS sandbox while hosting interactive `ui.html` panels inside a pure-Web `<WebView>` sandbox (official zero-permission tools include CodeSnap, Graph & Geometry Studio, Number Theory & Bitwise Lab, String Algorithm Debugger, and Complexity Estimator), alongside declarative Typst template plugins and `training_pack` plugins — all gated by Core-enforced `pending_trust` approval and permission allowlists.
- **AI Agent / MCP First-Class Support & Official Skills**: Desktop app, `xcpc` CLI, and `xcpc mcp` (stdio) share a single Rust Core covering search, statement editing, contest assembly, package verification/stress testing, snippet verification/TRD building, training & progression queries, and OJ import/export (`--read-only` guard + flicker-free reload). Install bundled [`xcpc-problem-creator`](./skills/xcpc-problem-creator/SKILL.md), [`xcpc-trd-curator`](./skills/xcpc-trd-curator/SKILL.md), and [`xcpc-plugin-creator`](./skills/xcpc-plugin-creator/SKILL.md) skills via `xcpc init --with-skills`.
- **Crafted Writing, Customization, Diagnostics & Bilingual UI**: Instant hot-switching between English and Simplified Chinese, `/` slash commands, inline floating math preview, drag-and-drop sample editor, asset gallery, Focus Mode, practical Vim subset, customizable `templates/*.typ`, and global appearance customization. Includes an independent multi-window `nsh-o11y` diagnostics console (`Ctrl+Shift+D` / `Ctrl+K`) with live frame/pipeline/IPC metrics, cross-thread trace waterfalls & baseline comparison, structured logs, and Perfetto JSON export while keeping the main workspace clutter-free.

<p align="center">
  <img src="./docs/images/build-en.png" width="100%" alt="XCPC Workstation Problem Build & Verification Console: interactive and OI subtask matrix, ILE deadlock detection, and bidirectional colored interaction transcript" />
</p>

<p align="center">
  <img src="./docs/images/library-en.png" width="100%" alt="XCPC Workstation Problem Library: collapsible group sidebar, dynamic contest grouping, Polygon import, verification status, and live statement preview" />
</p>

<p align="center">
  <img src="./docs/images/trd-en.png" width="100%" alt="XCPC Workstation Team Reference Document (TRD) Studio: chapter outline, 3-column landscape A4 live preview, and cumulative verification hashes" />
</p>

<p align="center">
  <img src="./docs/images/training-en.png" width="100%" alt="XCPC Workstation Training Dashboard Overview: cross-platform KPIs, progression band, past-year heatmap, native difficulty distribution and trend, tag breakdown, and per-OJ rating curves" />
</p>

<p align="center">
  <img src="./docs/images/progression-en.png" width="100%" alt="XCPC Workstation Progression View: 10-domain 110-node Algorithm Skill Tree DAG canvas, domain progress sidebar, and node inspector" />
</p>

<p align="center">
  <img src="./docs/images/tools-en.png" width="100%" alt="XCPC Workstation Tools Space: unified extension directory and pure-Web sandboxed official tool plugins running out of the box with zero permissions" />
</p>

---

## Download & Install

Download the latest release packages from [GitHub Releases](https://github.com/lihaoze123/xcpc-workstation/releases) (all desktop packages bundle the `xcpc` CLI):

| Platform | Recommended Package | Notes |
|---|---|---|
| **Windows (x86_64)** | `xcpc-workstation-*-windows-x86_64-setup.exe` | Per-user Inno Setup installer (no admin required, optional `PATH` entry for `xcpc`, in-app auto-update) |
| **Windows (x86_64)** | `xcpc-workstation-*-windows-x86_64.zip` | Portable archive (desktop app + `xcpc.exe`) |
| **macOS (Apple Silicon)** | `xcpc-workstation-*-macos-aarch64.dmg` / `.tar.gz` | Drag-to-install disk image (`.app` bundles `xcpc` CLI); `.tar.gz` supports in-app auto-update |
| **Debian / Ubuntu** | `xcpc-workstation_*_amd64.deb` | `sudo apt install ./xcpc-workstation_*_amd64.deb` |
| **Arch Linux** | `xcpc-workstation-*-x86_64.pkg.tar.zst` | `sudo pacman -U xcpc-workstation-*-x86_64.pkg.tar.zst` |
| **Generic Linux** | `xcpc-workstation-*-linux-x86_64.AppImage` / `.tar.gz` | Run AppImage directly; `.tar.gz` supports in-app auto-update |
| **CLI / MCP Only** | `xcpc-cli-*-{linux,windows,macos}-*.{tar.gz,zip}` | Headless `xcpc` binary for servers, CI, and AI agent environments |

> **Linux Runtime Dependencies**: The desktop app uses native GTK4 + WebKitGTK 6.0. `.deb` and `.pkg.tar.zst` declare these automatically; for AppImage or `.tar.gz`, make sure `gtk4` and `webkitgtk-6.0` are installed.

---

## Quick Start

### Desktop App

1. Launch **XCPC Workstation**.
2. On first launch, click **Open Example** to unpack the built-in example workspace (12 problems across 4 groups, 3 Typst typesetting showcases, 4 complete `--strict`-verifiable problem packages, and 2 contests), or click **New Workspace** to start a **Practice & Training** or **Problem Authoring & Publishing** workspace.
3. Press `Ctrl+K` to open the anchored command palette to jump to any problem, contest, or action (prefix with `>` to filter actions only), and `Ctrl+/` to view all keyboard shortcuts.

### Command Line (CLI)

```bash
# Initialize the built-in English example workspace (add --with-skills to install problem-creator skills)
xcpc init --example --lang en ./my-xcpc

# Build contest statement and editorial PDFs (outputs to my-xcpc/build/)
xcpc -w ./my-xcpc build contest welcome-round
xcpc -w ./my-xcpc build contest welcome-round --editorial

# Strictly verify all 4 bundled example packages (traditional / OI quitp / interactive+subtasks / 2-run)
for p in interval-sum weighted-walk hidden-peak secret-relay; do
  xcpc -w ./my-xcpc package build "$p" --strict
done

# Export the full contest to Hydro / DOMjudge ZIP packages
xcpc -w ./my-xcpc export hydro contest minimal-round
xcpc -w ./my-xcpc export domjudge contest minimal-round

# Import an external Polygon problem or contest ZIP
xcpc -w ./my-xcpc import polygon ./contest-package.zip

# Sync OJ training data and inspect progression
xcpc sync
xcpc -w ./my-xcpc training progression
```

---

## AI Agent / MCP Integration

Add the following configuration to Claude Desktop, Cursor, Codex, or any stdio MCP client (or copy the ready-made snippet from **Settings → Workspace** in the desktop app):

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

Append `"--read-only"` to `args` if you want to restrict the agent to review and diagnostics without modifying workspace files. Combine with `xcpc init --with-skills` to guide agents through full problem authoring, data generation, strict verification, and stress testing.

---

## Plugins & Extensions

Browse and install official tools, Typst template plugins, OJ sources (Luogu / NowCoder / QOJ), and training packs with one click from the **Tools** space extension directory, powered by the official [`xcpc-plugins`](https://github.com/lihaoze123/xcpc-plugins) repository (or manage and develop plugins via CLI):

```bash
# Scaffold a plugin project, hot-link it for development, and validate manifest/bundle rules
xcpc plugin init ./my-tool --template ui
xcpc plugin link ./my-tool
xcpc plugin check ./my-tool
```

- **Sandboxed by Default**: Pure-Web UI panels run inside an isolated `<WebView>` sandbox (no filesystem or Node access) and talk to the host strictly via the structured `window.xcpc` bridge. Background OJ sync and headless tools execute inside the Rust Core QuickJS sandbox with explicit allowlists for network domains, credentials, and workspace access.
- **Core-Enforced Trust Gate**: Zero-permission tools work out of the box. Any third-party plugin declaring network domains, credentials, or workspace permissions starts in `pending_trust` on install or permission expansion and is blocked by Rust Core until explicitly trusted.
- **Authoring Guide**: See the [Online Plugin Development Guide](https://lihaoze123.github.io/xcpc-workstation/en/plugins/) and [`docs/plugin-development.md`](./docs/plugin-development.md) for manifest specs, `@xcpc-workstation/plugin-sdk` APIs, single-file Vite bundling, and community registry submission; for AI-assisted plugin authoring, see [`skills/xcpc-plugin-creator/SKILL.md`](./skills/xcpc-plugin-creator/SKILL.md).

---

## Fonts

Release binaries bundle **Latin Modern** (body, math, monospace) and **JetBrains Mono** (code blocks), so English and math PDFs work out of the box. CJK characters automatically fall back to installed system fonts (such as SimSun/SimHei on Windows or Noto CJK on Linux).

To match the `olymp.sty` (`ctex` `fontset=founder`) Chinese typography reference identically, place the FounderType CJK font files in a `fonts/` directory next to the executable or point `XCPC_FONT_DIRS` to them.

---

## Roadmap & Current Status

- **Phase 1–2.5 (Completed)**: Open-directory problem library & multi-author Git workspaces, live-reference contest assembly / finalization / archiving, declarative `olymp-classic` / `cnoi-classic` / `minimal` template engine, Publishing Studio, English / Simplified Chinese i18n, slash commands, asset gallery, floating math preview, Vim mode, CLI, and MCP server.
- **Phase 3A–3D (Completed)**: End-to-end Problem Authoring & Verification (native `g++`/`clang++` + bundled `testlib.h`, 3-tier content-hash cache, strict verification gate, stress testing, ASan/UBSan check mode, zero-pollution external verifier trial runs & contest audits), Polygon ZIP import & DOMjudge / Hydro minimal ZIP export, library groups / batch operations, stdio interactive / multi-run communication / OI subtasks, plus official problem-creator skills.
- **Phase 4A–4D (Completed)**: Hybrid sandboxed plugin engine (Core QuickJS + Core-enforced `pending_trust` + pure-Web `<WebView>` sandbox `ui.html`), Codeforces / AtCoder training sync & training dashboard, pure plugin-hosted Tools space, `@xcpc-workstation/plugin-sdk` + Vite single-file toolchain, and official plugin repository [`xcpc-plugins`](https://github.com/lihaoze123/xcpc-plugins).
- **Phase 5A–5C (Completed, v0.5.0)**: Team Reference Document (TRD) & verifiable Algorithm Snippet library (open-directory `snippets/` and `trds/`, dependency DAG, single-file C++ bundler, cumulative verification hashes, three-source verification including Library Checker, `trd-compact` / `trd-book` templates, reversible finalization, desktop Algorithms space, and CLI / MCP / `xcpc-trd-curator` skill).
- **Phase 6A–6G (Completed, v0.6.0)**: Upgraded host framework to NSH 0.7.1 with `nshm` modules (`nsh-icon` / `nsh-o11y`), Core decoupling (`xcpc-app`), independent multi-window `nsh-o11y` diagnostics console, complete design-system & desktop UI overhaul (centralized tokens, physics-based spring motion), plus full Linux / Windows / macOS (Apple Silicon) platform polish, memory optimization, and the bilingual documentation site.
- **Phase 7A–7C (Completed, v0.7.0)**: Shipped Plugin API v2 — pure declarative Typst template plugins, independent editorial templates with offline bundled Touying 0.8, unified QuickJS/WebView workspace read projections and Core-gated `workspace_write`, pure in-memory Typst/LaTeX rendering, in-memory ZIP & SHA-256, and `@xcpc-workstation/plugin-sdk` `v0.3.0`.
- **v0.7.1 Update (Completed, v0.7.1)**: Added native **functional interactive problems (`grader/`)** — orthogonal single-process and dual-process functional interactive/communication support, `-I grader/` header isolation with cached multi-source and ASan/UBSan compilation, `--strict` `sample_grader.cpp` compile gate, Hydro / DOMjudge export support, desktop Submission toggle & Grader file tabs, and full CLI (`--grader` / `--sample-grader`), MCP, and authoring skill coverage.
- **Phase 8 (Beta, v0.8.0-beta.1 – beta.4)**: Personal Training Progression & app-wide UI craft refinement — 10-domain 110-node Algorithm Skill Tree (unified 0–100 proficiency, single counting standard, batch domain overrides), three-layer Problem Sheets (built-in SFOI Luogu sheet + `training_pack` plugin sheets + workspace sheets), and 43 declarative Milestone Achievements (27 metric primitives); multi-OJ native difficulty scales, built-in WebView web sign-in proxy, and one-click statement/sample ingestion (Luogu / NowCoder / QOJ plugins in the default registry); flat anti-nesting surface architecture, unified collapsible sidebars, OKLCH non-text color calibration, rebuilt Training Overview, and unified rating bands.

Full design specifications (in Chinese) live under [`docs/`](./docs/README.md) ([Product](./docs/product.md), [Architecture](./docs/architecture.md), [Statement Style](./docs/statement-style.md), [Design System](./docs/design-system.md), [Roadmap](./docs/roadmap.md)).

---

<details>
<summary><strong>Building from Source & Development (Nix Flake)</strong></summary>

The repository uses a Nix Flake to pin the Rust toolchain, NSH 0.7.1, `sccache`, and reference fonts:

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

# Local packaging (UPX disabled by default; pass --upx to enable)
scripts/package.sh --target linux
```

</details>

---

## Community & Feedback

- **QQ User Group**: `1134941278` (feedback on typesetting, problem authoring, training progression, custom templates, and feature ideas welcome)
- **Issues & Feature Requests**: Open a [GitHub Issue](https://github.com/lihaoze123/xcpc-workstation/issues). When reporting a bug, use **Settings → About → Copy Diagnostics** in the desktop app to attach environment details.

## Acknowledgements & License

- Default statement layout is inspired by [`olymp.sty`](https://github.com/GassaFM/olymp.sty/), the CNOI preset draws inspiration from [`Wallbreaker5th/fuzzy-cnoi-statement`](https://github.com/Wallbreaker5th/fuzzy-cnoi-statement), and judging primitives & standard checkers are powered by [`testlib.h`](https://github.com/MikeMirzayanov/testlib).
- The built-in problem sheet `builtin:sfoi-luogu` is adapted from **StudyingFather**'s [`SFOI-Team/luogu-problem-list`](https://github.com/SFOI-Team/luogu-problem-list) ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) / [SATA](https://github.com/zTrix/sata-license)).
- Built with [Typst](https://typst.app/), [NSH](https://github.com/longbridge/nsh), and [MiTeX](https://github.com/mitex-rs/mitex); bundled offline fallback packages include [CeTZ](https://github.com/cetz-package/cetz) (LGPL-3.0), [oxifmt](https://github.com/PgBiel/typst-oxifmt), [Pinit](https://github.com/OrangeX4/typst-pinit), [Mannot](https://github.com/y-nakagami/mannot), and [Tiptoe](https://github.com/Mc-Zen/tiptoe).
- Licensed under the [Apache License 2.0](./LICENSE).
