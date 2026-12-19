# Changelog

All notable changes to **Sheets** (`obsidian-sheets`) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.3] - 2026-12-19

### Added
- Leading active-mode icon on the toolbar cell type selector button (reflecting both cell-level and column-inherited formats).
- **Print** action in Obsidian's three-dot pane menu and command palette, producing print-ready tables with repeating headers, page orientation, and cross-platform support (native print dialog on desktop, print-ready PDF share/download on mobile).
- Save destination modal when exporting spreadsheets, allowing users to pick a vault folder (with autocomplete) and filename or save directly to their device.
- Excel currency format detection (`BRL`, `EUR`, `GBP`, `JPY`, `USD`, and ISO currency codes) during `.xlsx` import.
- Optional **Show sheets in graph view (experimental)** toggle in Settings with live attach/detach and localization across all 35 major languages.
- `CHANGELOG.md` and automated release-notes extraction in the GitHub Actions release workflow.

### Changed
- Isolated all undocumented Obsidian internal API accesses (`embedRegistry`, graph view internals, `vault.getConfig`) in `src/obsidian/internals.ts` with feature detection and silent graceful degradation, enforced by an ESLint double-cast guard.
- Cached parsed cell merges and O(1) cell lookup maps per sheet for faster scrolling and selection on sheets with many merged ranges.
- Modularized `WorkbookStore`, built-in formula functions, XLSX/ODS importers, `SheetView` actions/recovery UI, pure `GridMetrics` geometry, and `ExchangeRateService`, backed by an expanded 86-test unit suite.

### Fixed
- Prompted before replacing unsaved local edits when a `.sheet` file changes externally on disk (e.g. via Sync or Git), letting users keep their edits or load the disk version.
- Kept active cell and range selection borders strictly below frozen rows and columns when scrolling normal cells, while pinning selection borders inside frozen layers when a frozen cell is selected.
- Preserved cell format types and symbols (currency, percentage, number, auto, date, and text) — including column-inherited formats — when increasing or decreasing decimal places.
- Fixed `.xlsx` and `.ods` XML parsers so self-closing empty cells (`<c .../>`) and style entries (`<xf .../>`) no longer swallow the following cell (e.g., emptying Column A on import) or shift style/date indices.

## [1.0.2] - 2026-12-10

### Added
- Merge and unmerge cells with a dual split toolbar button, context menu options, data-loss confirmation dialog, and full XLSX, ODS, HTML, and embed support.
- Experimental multi-format spreadsheet importer (CSV, TSV, TXT, XLSX, ODS, Markdown, HTML, JSON, `.sheet`) with dynamic per-format options and live table preview.
- `=FX()` currency conversion formula with on-demand live exchange rates, local offline caching, and a manual refresh command.
- Spreadsheet-only zoom controls in the toolbar alongside `Ctrl+scroll` and `Ctrl`/`Cmd` `+`/`-`/`0` shortcuts.
- Reading/editing view mode toggle button beside Export and corresponding command palette action.
- Vertical alignment selector (top, middle, bottom).
- Row height resizing and move row/column actions in header context menus.
- Desktop grid-edge and corner drag handles to add or trim rows and columns.
- Animated drag-and-drop reordering for rows and columns.
- Per-tab scroll position memory during a session, opening unvisited tabs at the top.
- Dedicated toolbar buttons for decreasing/increasing decimal places and Lucide icons for every cell type option in format menus.

### Changed
- Replaced manual header positioning with CSS sticky layers for jitter-free headers and frozen panes.
- Temporarily disabled the font family selector in the UI and `.sheet` schema.

### Fixed
- Kept mobile sheet tabs and touch action bar clear of Obsidian's floating navigation bar.
- Called `super.onOpen()` in `SheetView` so clicking the header title renames `.sheet` files natively.
- Reset drag state before move commits, polished reading view presentation, and centered toolbar labels.
- Removed unsupported ODT import option and fixed spreadsheet import destination routing.

## [1.0.1] - 2026-12-10

### Added
- Native `.sheet` spreadsheet view for Obsidian (desktop and mobile) with a 2D virtualized grid and full keyboard navigation.
- Formula engine with recursive-descent parser, built-in spreadsheet functions, range-aware dependency graph, `#CYCLE!` detection, AST reference rewriting, and live formula reference highlighting.
- Locale-aware number, currency, percent, and date formatting and input parsing, including decimal-comma locales.
- Full Obsidian internationalization across 73 registered locales (35 complete languages), automatic locale currency detection, custom currencies, and optional localized formula names.
- Multi-format export support for CSV, TSV, Obsidian Flavored Markdown tables, JSON, aligned plain text, HTML, multi-sheet Excel (`.xlsx`), OpenDocument (`.ods`), and paginated vector PDF.
- Live Preview and Reading View `.sheet` embeds (`![[file.sheet#Tab!A1:D10]]`), starter templates, and Obsidian Graph View link integration.
- Formatting toolbar with toggle popovers, theme-adaptive color swatches, custom color wheel, font size presets, cell borders, 3-state text wrapping/overflow, selection summary stats, and undo/redo history.
- Drag-and-drop reordering for rows, columns, and cell ranges, plus 60fps column resize preview and quick add row/column buttons.
- Responsive mobile touch bar, customizable UI visibility settings, and automated GitHub Actions Obsidian plugin release workflow.

[Unreleased]: https://github.com/cainamaturo/obsidian-sheets/compare/1.0.3...HEAD
[1.0.3]: https://github.com/cainamaturo/obsidian-sheets/compare/1.0.2...1.0.3
[1.0.2]: https://github.com/cainamaturo/obsidian-sheets/compare/1.0.1...1.0.2
[1.0.1]: https://github.com/cainamaturo/obsidian-sheets/releases/tag/1.0.1
