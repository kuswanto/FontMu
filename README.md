# FontMu (Open Source)

**Font management, focused on you.**

FontMu is a modern, lightweight macOS font manager built with **Tauri v2**, **Rust**, **React**, and **Tailwind CSS**. This repository houses the open-source desktop app and the shared [`fontmu-core`](./crates/fontmu-core) library crate.

## Features (Open Source Edition)

- **Library scanner** — Indexes `~/Library/Fonts`, `/Library/Fonts`, `/System/Library/Fonts`, watched folders, and fonts registered by other apps (Adobe Fonts, other font managers, on-demand system fonts). Reads every face of `.ttc`/`.otc` collections; uses Core Text for `.woff`, `.woff2` and `.dfont`. Scans are parallel, memory-mapped and incremental (unchanged files come from a SQLite cache).
- **Real activation & deactivation** — Core Text `CTFontManagerEnableFontDescriptors` toggles fonts system-wide without moving files; fonts outside the standard folders are registered with `CTFontManagerRegisterFontsForURL`. State is read back from `CTFontManagerCopyAvailableFontURLs`, so FontMu always shows what apps actually see. System fonts are protected.
- **Google Fonts** — Browse the full catalog (~2,000 families, no API key) with search, category, language and variable filters, live previews, one-click install (variable files preferred) and removal. The catalog is cached for offline use.
- **Collections** — Font Book–style sidebar with manual collections (drag fonts onto them, rename inline, bulk activate/deactivate), smart collections (Active, Inactive, Variable, Fixed Width), your preferred languages, and watched folders.
- **Previews** — Grid, sample and list views with a size slider, per-face previews (even for inactive fonts and collection faces), variable axis sliders, and an info inspector.
- **Native macOS feel** — Transparent window with sidebar vibrancy, floating glass toolbar controls, native context menus and dialogs, light & dark mode, system accent color.

### Keyboard

| Keys | Action |
|---|---|
| ⌘F / ⌘K | Search |
| ⌘1 ⌘2 ⌘3 | Grid / Samples / List |
| ⌘I | Toggle info panel |
| ⌃⌘S | Toggle sidebar |
| ⌘N | New collection |
| ⌘R | Rescan fonts (or refresh the Google catalog) |
| Arrows, ⌘A, ⇧/⌘-click | Navigate and select |
| Space | Activate / deactivate selection |
| ⌫ | Remove selection from the current collection |

## Repository Layout

```text
fontmu/
├── crates/
│   └── fontmu-core/          # Shared Rust library (also consumed by fontmu-pro)
│       ├── src/activation/   #   Core Text activation (macOS) + fallback
│       ├── src/scanner.rs    #   Discovery, parsing, script detection, TTC face extraction
│       ├── src/db.rs         #   SQLite: scan cache, collections, watched folders
│       ├── src/google_fonts.rs  # Catalog + downloads
│       ├── src/library.rs    #   High-level Library service used by the apps
│       └── examples/scan.rs  #   Dev tool: scan this Mac and print stats
├── src/                      # React + TypeScript + Tailwind CSS UI
│   ├── components/           #   Sidebar, Toolbar, library views, Google view, Inspector
│   └── lib/                  #   Tauri API, font loading, families, menus
└── src-tauri/                # Tauri v2 desktop application shell
```

Data lives in `~/Library/Application Support/app.fontmu.desktop/` (`library.sqlite`, the Google Fonts catalog cache, and installed Google Fonts).

### Sandbox-ready

The same code runs inside the Mac App Store sandbox: Core Text activation works there, the
user's real `~/Library/Fonts` is found through the password database (inside the sandbox
`$HOME` is the app's container), and watched folders keep a security-scoped bookmark so they
stay readable after relaunch.

### Extending

The App Store edition (private `fontmu-pro` repo) builds this app and adds features through
two seams: `fontmu_app_lib::{builder, setup, invoke_handler}` in Rust, and
`FontMuExtensions` (`src/lib/extensions.ts`) for extra sidebar views and settings tabs.

## Development

```bash
pnpm install
pnpm tauri dev

# Rust tests & lint
cargo test
cargo clippy --all-targets

# Benchmark a scan of this Mac's fonts (read-only)
cargo run --release -p fontmu-core --example scan
```

## License

[MIT](./LICENSE)
