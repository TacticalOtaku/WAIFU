# Changelog

## 2.0.0

### Breaking Changes

- Raised minimum compatibility to Foundry VTT `14.371` (maximum `14`) and declared `dnd5e` `6.1.2` in the module manifest.
- Updated saved and exported audit reports to `schemaVersion: 3`. Reports no longer store `scenes.allItems`, `flags.items`, or `settings.allItems` (replaced by `settings.stateSummary`). Existing saved reports migrate automatically on read.
- Removed pre-v14 fallbacks for top-level scene backgrounds/foregrounds and old `ActiveEffect` `changes` paths.

### Added

- Checks scene thumbnails (`Scene.thumb`), level fog images (`Level.fog.src`, read-only), and `JournalEntryPage` media (`image`, `pdf`, and `video`) for missing files. PDF pages use header-only checks.
- Flags legacy 4-part v10 `Compendium.<scope>.<pack>.<id>` references with a `legacy-format` warning.
- Scans world `Item` effects, embedded `Item` effects, `Actor` effect origins, nested flags on effects, region behaviors, and token deltas, and Loreframe pin blocks in journals.
- Checks `loreframe.bookmarks` in read-only mode when Loreframe is active and hides edit actions for read-only bookmark rows.

### Changed

- Replaced deprecated deletion and replacement update keys with Foundry 14 data operators, moved effect cleanup to `ActiveEffect` V2 `system.changes`, and updated the Settings sidebar button placement for Foundry `14.371`.
- Duplicate wall detection now compares one-way wall direction (flipping left/right for reversed segments), door state, door sound, threshold settings, and v14 levels.
- Exported Markdown, HTML, and Journal reports now show truncation notes when long tables are shortened.
- Matched standalone HTML report styling to the current interface colors and fonts.

### Fixed

- Fixed compendium link cleanup in the Actors & Items audit so short IDs no longer collide with longer IDs sharing the same prefix.
- Fixed double-counting oversized non-WebP images in the severity overview table and duplicate byte totals for reused scene textures.
- Fixed chat pruning with `keepLast: 0` (previously fell back to `100`).
- Fixed partial failures when deleting a flag group so untouched documents remain in the report.
- Fixed manual replacement of missing `#anchor` links so custom link labels stay intact.
- Fixed progress text during WebP conversion and backup restores, and fixed largest-resolution comparisons across uneven aspect ratios.

### Performance

- Added document caching, lookup deduplication, and bounded concurrency during `@UUID` scans.
- Compacted stored world audit reports and batched level and tile updates per scene during WebP conversion.
- Reduced unnecessary data cloning when reading world snapshots and patching nested UUID references.

### Removed

- Removed unused localization strings, unused theme tokens and styles, and legacy pre-v14 compatibility fallbacks.

## 1.4.0

### Interface

- Redesigned the overview, tabs and entity audit for Night and Parchment with bundled Unbounded, Onest and JetBrains Mono.
- Added filter counts, one-click reset, hidden selection counts, keyboard search and scene inspector dismissal.
- Aligned checkboxes with Foundry controls, preserved drafts when toggling fixes, and validated threshold edits before saving.

### Performance

- Tables now render when their tabs first open. Charts and UUID match rankings are reused within each audit.
- Removed duplicate writes to world settings and redundant statistics calculations.

### Fixes

- UUID edits now affect only the selected occurrence. The source column identifies the document containing the link, and macro calls only offer supported actions.
- Fixed stale report previews, filtering for oversized settings, media progress details and missing chat and media penalties in score breakdowns.
- Saving audit thresholds preserves untouched byte limits and respects a zero wall tolerance.

## 1.3.1

### Fixed

- **Busy progress ring animation across consecutive deletions:** Removed competing non-awaited `render({ force: false })` calls during active `_runBusyTask` operations in `WaifuBaseApp`, explicitly reset `stroke-dashoffset` to `0%` after un-hiding the overlay (`requestAnimationFrame` transition trigger), awaited post-commit `masthead`/`main` re-renders under `data-busy="true"` in `WaifuAuditApp`, and yielded periodic UI animation frames during batch mutations in `auto-fixer.mjs`.
- **Standalone Actors & Items window styling & overlay backdrop:** Added `waifu-window` and `waifu-root` classes to `WaifuEntityAuditApp` and replaced an undefined `--canvas` variable in `.waifu-busy-overlay` with `--surface-0` and `--scrim`.

### Changed

- **Deferred report preview rendering & revision caching:** `WaifuAuditApp` now skips generating Visual HTML, Markdown, and Journal report previews while working in other tabs (`Hub`, `Scenes`, `@UUID`, `Storage`, `Actors & Items`), computes only the active preview mode when entering `6 · Report` or switching preview formats asynchronously via `#scheduleDeferredReportPreview()`, and caches output per mutation revision.
- **Lifecycle regression coverage:** Added automated tests verifying consecutive same-section deletion animations and deferred per-mode report preview rendering (`test/app-lifecycle.test.mjs`).

## 1.3.0

### Added

- **Persistent audit report & manual subsequent scans:** Persists the latest world audit in the `lastAuditReport` world setting so reloads restore the previous report immediately; automatic scanning now runs only on the very first launch when no saved report exists, while all subsequent world audits are triggered manually.
- **Local report reconciliation & multi-select bulk actions:** Cleaning, deleting, replacing, unlinking, or ignoring items now reconciles the saved report in place (`scripts/core/report-sync.mjs`) without re-running the world audit, paired with `Select All` / `Shift+Click` range multi-select bars across Scenes, `@UUID` References, World Settings, and Document Flags.
- **Tinted circular progress overlay:** Replaced the inline top progress bar with a dimmed modal-style overlay (`WaifuBaseApp` + `templates/partials/busy-overlay.hbs`) featuring a circular SVG progress arc, percentage readout, active operation stage, exact target key/document/path detail text, and cancellation support during audits, cleanups, deletions, WebP conversions, and backup restores.
- **Drag-and-drop Actors & Items JSON Audit (`WaifuEntityAuditApp` & Hub Tab 7):** Empty-by-default inspection view (standalone window via masthead, Scene Controls, Module Settings, or `WAIFU.openEntityAudit()`, plus integrated Hub card/tab) accepting dragged `Actor`, `Item`, `Folder` (with recursive subfolders), and `Compendium` packs (`Actor`/`Item`) to detect and safely clean orphaned or inactive module flags, `prototypeToken.flags`, embedded `Item`/`ActiveEffect` flags, `ActiveEffect.changes`, residual `@UUID` links, and `modules/<id>/` strings while skipping `_stats`, `flags.core`, and locked compendiums without scanning the world.
- **Expanded automated tests:** Added [test/entity-audit.test.mjs](test/entity-audit.test.mjs), [test/report-sync.test.mjs](test/report-sync.test.mjs), and [test/app-lifecycle.test.mjs](test/app-lifecycle.test.mjs) covering JSON entity inspection, atomic effect cleanup, report persistence, local reconciliation, and progress overlay behavior.

### Changed

- **Shared window architecture:** Extracted common localization, theme, dialog, and progress-overlay mechanics into `WaifuBaseApp` (`scripts/app/base-app.mjs`) and shared entity-drop logic into `EntityAuditController` (`scripts/app/entity-audit-controller.mjs`).
- **Documentation & localization:** Updated synchronized English and Russian translations (`538` keys) and expanded `README.md` / `README.ru.md`.

## 1.2.1

### Fixed

- **Scene Drawer slot labels:** Resolved missing slot labels (`undefined (level-background)` / `undefined (tile)`) for healthy assets inside the Level 2 Scene Inspector Drawer by sharing `formatAssetSlotLabel` across all scene assets.
- **Parchment theme heading contrast:** Raised CSS specificity over Foundry v14 `.theme-dark` heading defaults (`h1`–`h4`, card titles, bold labels) with explicit `color: var(--text)` and `text-shadow: none` so Parchment mode maintains high dark-ink contrast.
- **`@UUID` clean-world chart copy:** Updated the empty-state message in **Top Documents with Broken `@UUID`** when links were scanned with zero broken matches (`No broken @UUID references found.` / `Битых ссылок @UUID не найдено.`).
- **Threshold grid legibility:** Made the inline 15-threshold editor responsive (`auto-fit`) with clean multi-line label wrapping so longer setting names remain readable on narrower windows.

### Added

- **Foundry v14 runner & auto-fixer integration test suite:** Added [test/autofix-integration.test.mjs](test/autofix-integration.test.mjs) covering multi-level audits, wall/light/token cleanup, `@UUID` replace & unlink, orphaned storage deletion, chat pruning, stale combats, ignore toggles, and JSON backup/restore.

## 1.2.0

### Added

- **Central Hub & 3-Level Drill-Down Architecture:** Replaced the static sidebar layout with a compact masthead and a 6-card Bento Central Hub (`1 · Integrity Score & Trend`, `2 · Auto-Fix & Maintenance`, `3 · Scenes & Media`, `4 · @UUID Links & Anchors`, `5 · Database Storage & Flags`, `6 · Report, Export & Thresholds`) where every summary window drills down in-place into detailed analytics with a `← All Windows` breadcrumb bar and quick-jump pills.
- **Interactive Dry-Run Auto-Fix Queue:** Dedicated Fix Center view with per-category checkboxes, optional automatic JSON backup toggle (`Download JSON backup before deleting`), and consolidated batch execution alongside Chat Log, Stale Combats, Non-Scene 404 Media, Unused `waifu-optimized`, and Ignore Rules maintenance actions.
- **Level 2 Slide-Over Scene Inspector Drawer:** Opens directly from Hub scene cards or the Scenes table to inspect per-level `Scene.levels` backgrounds/foregrounds and `Tiles`, trigger 1-click WebP conversion, clean walls, disable animated lights, remove orphaned tokens, or focus on the canvas without losing table filters.
- **Inline 15-Threshold Audit Studio:** Edit all 15 audit thresholds and AIM switch toggles right beside live Visual, Markdown, and Journal report previews (`Report Studio`).
- **Compact Hub Visualizations:** Added micro-sparkline (`renderCompactSparklineSvg`), segmented penalty bar (`renderCompactBarHtml`), trend chart gridlines, and narrow (`< 860 px`) stacked list navigation.

### Changed

- **AIM Visual Tokens & Unified Typography:** Updated Night/Parchment surface ladders, contrast-safe `*-soft` badge fills inside nested rows, unified bi-script `--font-display: var(--font-ui)` (`Onest Variable`), and compositor-only `data-motion` animations (`full` / `reduced` / `off`).

## 1.1.0

### Added

- **Missing media & asset byte-size audits:** Detect missing HTTP 404 media references across scenes, actors, tokens, items, and playlists, inspect scene/tile asset file sizes against `maxAssetBytes`, and identify unreferenced files left in `waifu-optimized/`.
- **Wall & token scene cleanup:** Detect near-duplicate walls within `nearDuplicateWallTolerance`, add one-click/batch near-duplicate wall deduplication, clean orphaned tokens missing linked actors, and focus/ping scenes directly on the canvas.
- **Extended `@UUID` and `#anchor` auditing:** Validate `#anchor` targets, relative references, and embedded document links, with a manual document picker (`Pick...`), optional `{label}` sync on replace, and dry-run confirmations.
- **Health history & JSON backup restore:** Track health trend sparklines across scans, compare against exported JSON reports, configure audit ignore rules, restore settings/flags/scene paths/walls from JSON backups, and archive/prune bloated chat logs and stale combats.

### Changed

- **UI & typography polish:** Adopted AIM-consistent `Night` and `Parchment` themes with bundled **Onest Variable** typography, sticky table headers, and themed `DialogV2` confirmation modals.
- **CI workflow:** Added automated static manifest/i18n checks and unit tests via `.github/workflows/ci.yml`.

## 1.0.0

### Added

- **Initial public release:** Report-first Foundry VTT v14 diagnostic dashboard (`Masthead`, `Report Outline Sidebar`, and analytical tabs for `Executive Overview`, `Scenes & Media`, `@UUID Integrity`, `Settings & Flags`, and `Full Report`).
- **World audits & auto-fixes:** Multi-level `Scene.levels` texture/wall/light/animation scanning, in-browser WebP conversion with protected path safety, `@UUID` scanning (including `Loreframe` HTML blocks) with fuzzy replacement/unlinking, orphaned/bloated storage inspection with JSON backups, inline SVG charts, statistical distributions, and exports to standalone `.html`, `.md`, `.json`, and Foundry `JournalEntry`.
- **Bilingual localization:** Full English (`en`) and Russian (`ru`) translations with bundled **Onest Variable** (`OFL-1.1`) fonts.
