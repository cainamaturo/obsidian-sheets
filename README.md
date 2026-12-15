# Sheets for Obsidian

A lightweight, deeply Obsidian-native spreadsheet plugin. Designed to feel like a built-in Obsidian view alongside Tables, Properties, Canvas, and Bases—with fast virtual scrolling for large lists, practical formulas, rich theme-adaptive styling, multi-format exports, automatic light/dark & community theme adaptation, full Obsidian localization, and mobile-first touch support.

## Features

- **Native Obsidian aesthetic:** Uses only Obsidian CSS variables (`--table-*`, `--background-*`, `--text-*`, `--interactive-accent*`, `--color-*-rgb`), Lucide icons, and native Obsidian settings groups, pane menus, and popovers. Automatically adapts to Light mode, Dark mode, Minimal, Things, Catppuccin, Nord, and custom snippets—zero theme toggles or CSS filter hacks.
- **Fast on long lists:** 2D virtualized DOM grid with compositor-sticky headers & frozen panes, prefix-sum indexing, 60 fps live column resize preview, and range-aware incremental formula recalculation handles 10,000+ rows smoothly.
- **Rich styling & layout:**
  - Toggle popovers for text color and cell fill with Obsidian semantic swatches, active indicator bars, recent colors, and custom hex/color wheel.
  - Cell borders popover with 10 placement presets (all, inner, horizontal, vertical, outer, individual sides, clear), 5 line styles (thin, medium, dashed, dotted, double), and border color.
  - Font size picker, bold/italic/strikethrough, horizontal & vertical alignment (`top` / `middle` / `bottom`), **merge/unmerge cells** (all, horizontal, vertical — preserved in `.sheet`, embeds, HTML, `.xlsx`, and `.ods`), and 3-state text wrapping (`overflow` → `wrap` → `clip`).
  - Quick `+` buttons, animated drag-and-drop reordering for rows and columns (with automatic formula reference updates), and desktop outer-edge/corner drag handles to add or trim rows and columns without deleting content.
  - **Reading / Editing view toggle** in the view header (matching Obsidian Markdown notes) for distraction-free viewing without gridlines or editing chrome, plus **spreadsheet-only zoom** (`50%`–`200%`) via toolbar `- / 100% / +`, `Ctrl/Cmd + +/-/0`, or `Ctrl + scroll` (when Obsidian's *Quick font size adjustment* is enabled).
  - Granular **Interface elements** toggles in Settings (show/hide toolbar, formula bar, sheet tabs, selection summary, gridlines, column/row headers, quick add buttons, mobile bar).
- **Practical formula engine:** Arithmetic, comparisons, string concatenation (`&`), ranges (`A1:A500`, open column ranges `D2:D`), absolute anchors (`$B$7`), cross-sheet references (`Expenses!D2:D`), ~45 built-in functions, live multi-color reference highlighting & click/drag range picking while editing formulas, circular-reference detection (`#CYCLE!`), and automatic reference rewriting when moving, inserting, or deleting rows/columns.
- **Obsidian ecosystem & multi-format export:**
  - Clickable `[[wikilinks]]` (with hover preview) and Markdown/URL links inside cells.
  - Embed sheets directly in notes with `![[Expenses.sheet]]`, `![[Expenses.sheet#Summary]]`, or `![[Expenses.sheet#Summary!A1:C6]]` in both Reading View and Live Preview.
  - Convert any Markdown table into a `.sheet` file, **import spreadsheets (experimental)** from **CSV**, **TSV**, **Excel (`.xlsx`)**, **OpenDocument (`.ods`)**, **Markdown (`.md`)**, **HTML**, **JSON**, or `.sheet` with dynamic per-format options and live preview, or export via the header Export button to **CSV**, **TSV**, **Markdown (`.md`)**, **JSON**, **Plain text (`.txt`)**, **HTML**, **Excel (`.xlsx`)**, **OpenDocument sheet (`.ods`)**, and **PDF**.
  - Consolidated actions in Obsidian's native 3-dot pane menu, live selection summary (`Sum · Avg · Count`, click to copy), and starter templates (`Blank`, `Expense tracker`, `Monthly budget`).
- **Localization & currencies:**
  - Automatically follows Obsidian's UI language across all 73 official Obsidian locale codes (35 full built-in languages with smart fallback chains, plus optional user overrides at `<configDir>/plugins/sheets/locales/<lang>.json`).
  - Automatic locale-matched default currency, decimal/thousands separators, CSV delimiter, and decimal-comma number input, plus **Custom currencies** in Settings (e.g., BTC, USDT, or local formats).
  - Optional **Localized formula names** (e.g., `=SOMA(A1:A5)`, `=SE(A1>0; 1; 0)` in Portuguese, Spanish, French, German, Italian, Dutch, Polish, Russian, Nordic, Turkish, and more)—while **always saving canonical English formulas** to `.sheet` JSON for universal portability.
- **Mobile-first ergonomics:** Browse-first touch navigation (single tap selects without popping up the keyboard; double tap or **Edit** starts editing), 44 px touch targets, formula quick-keys strip, safe-area insets, and long-press native bottom-sheet menus.
- **Safe file handling:** Versioned, sparse, diff-friendly JSON in `.sheet` files. Corrupt files pause autosave and display a recovery screen; legacy FortuneSheet `.sheet` files offer non-destructive one-click conversion to a new copy.

## Supported Functions

| Category | Functions |
| :--- | :--- |
| **Math & aggregation** | `SUM`, `SUMIF`, `SUMIFS`, `SUMPRODUCT`, `AVERAGE`, `AVERAGEIF`, `COUNT`, `COUNTA`, `COUNTBLANK`, `COUNTIF`, `COUNTIFS`, `MIN`, `MAX`, `MEDIAN`, `ROUND`, `ROUNDUP`, `ROUNDDOWN`, `FLOOR`, `CEILING`, `ABS`, `MOD`, `POWER`, `SQRT`, `INT`, `SIGN` |
| **Logic** | `IF`, `IFS`, `IFERROR`, `IFNA`, `AND`, `OR`, `NOT`, `XOR`, `SWITCH`, `ISBLANK`, `ISNUMBER`, `ISTEXT`, `ISERROR` |
| **Lookup** | `VLOOKUP`, `XLOOKUP`, `INDEX`, `MATCH` |
| **Text** | `CONCAT`, `CONCATENATE`, `TEXTJOIN`, `LEFT`, `RIGHT`, `MID`, `LEN`, `TRIM`, `LOWER`, `UPPER`, `PROPER`, `SUBSTITUTE`, `FIND`, `SEARCH`, `TEXT`, `VALUE` |
| **Date** | `TODAY`, `NOW`, `DATE`, `YEAR`, `MONTH`, `DAY`, `DAYS`, `DATEDIF`, `EDATE`, `EOMONTH`, `WEEKDAY` |
| **Currency** | `FX(from, to, [amount])` — live/cached exchange-rate lookup and conversion (e.g. `=FX("USD", "BRL", 100)`) |

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Arrow keys` / `Tab` / `Shift+Tab` | Move active cell |
| `Shift+Arrow` | Extend selection range |
| `Ctrl/Cmd+Arrow` | Jump to edge of contiguous data |
| `Enter` / `F2` / double-click | Edit active cell |
| Any printable character | Replace cell and start editing |
| `Esc` | Cancel current edit / close popover |
| `Delete` / `Backspace` | Clear selected values |
| `Ctrl/Cmd+C` / `X` / `V` | Copy / cut / paste (TSV + relative formula shifting) |
| `Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z` | Undo / redo |
| `Ctrl/Cmd+B` / `Ctrl/Cmd+I` | Toggle bold / italic |
| `Ctrl/Cmd+F` | Find in active sheet |
| `Ctrl/Cmd+A` | Select entire sheet |
| `Ctrl/Cmd++` / `-` / `0` | Zoom spreadsheet in / out / reset to 100% |
| `Ctrl+Scroll` | Zoom spreadsheet (when Obsidian's *Quick font size adjustment* is enabled) |

## Embedding Sheets in Notes

```markdown
![[Expenses.sheet]]
![[Expenses.sheet#Summary]]
![[Expenses.sheet#Summary!A1:C6]]
```

Embedded tables update automatically when the `.sheet` file changes and inherit your theme's native table styling (including font sizes, colors, borders, and wrap modes).

## `.sheet` File Format

Spreadsheets are stored as deterministic, 2-space-indented UTF-8 JSON with sparse cell storage and column-level defaults so files stay compact and Git-friendly. Formulas are always persisted in canonical English regardless of display locale. See [fixtures/expenses-example.sheet](fixtures/expenses-example.sheet) for a complete example.

## Mobile & Sync Setup

`.sheet` files work natively on Obsidian Desktop, iOS, and Android (`isDesktopOnly: false`):

- **Obsidian Sync:** Enable **Settings → Sync → Sync all other types** on both desktop and mobile so `.sheet` files synchronize across devices.
- **iCloud / Git / Syncthing:** `.sheet` files are plain UTF-8 text and sync automatically.
- Ensure the **Sheets** plugin is installed and enabled on your mobile device.

## Network Usage & Privacy

Sheets works **100% offline** by default and makes **zero unsolicited network requests**.

- **Optional live exchange rates (`=FX()`):** Only when a spreadsheet evaluates `=FX(from, to, [amount])` (or when you run **Refresh currency exchange rates**) and **Settings → Sheets → Live exchange rates (FX)** is enabled, the plugin fetches a public USD-based exchange-rate table via Obsidian's `requestUrl()` from:
  1. Primary: `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json` (open-source CC0 currency API)
  2. Fallback: `https://api.frankfurter.dev/v1/latest?base=USD` (open-source European Central Bank reference rates)
- **No vault or user data is ever sent.** No API key or account is required.
- Fetched rates are cached locally in plugin settings (`data.json`) for 6 hours so sheets continue evaluating offline. You can disable network access completely at any time in **Settings → Sheets → Live exchange rates (FX)**.

## Private API Usage

Three optional conveniences inspect undocumented Obsidian internals (all isolated in [src/obsidian/internals.ts](src/obsidian/internals.ts), feature-detected, wrapped in `try/catch`, and checked against Obsidian 1.16.0):

- `app.embedRegistry` — native `![[file.sheet]]` Live Preview embeds (falls back to a standard `MarkdownPostProcessor` in Reading View if unavailable).
- `graph` / `localgraph` view internals (`renderer.setData`, `dataEngine`) — displays `.sheet` nodes and links in Graph View (can be toggled off via **Settings → Sheets → Show sheets in graph view (experimental)** and silently no-ops if unavailable).
- `vault.getConfig("baseFontSizeAction")` — respects Obsidian's *Quick font size adjustment* setting for `Ctrl+Scroll` zoom (defaults to enabled if unavailable).

## Development

> On Windows PowerShell, use `npm.cmd` and `npx.cmd` if execution policy restricts `npm.ps1`.

```powershell
npm.cmd install        # installs deps and activates .githooks via prepare
npm.cmd run check        # typecheck + eslint + vitest + build + CSS, i18n, line-count & size guardrails
npm.cmd run sync:i18n    # synchronize locale files with src/i18n/locales/en.json
npm.cmd run dev          # esbuild watch mode
npm.cmd run deploy:test  # deploy strictly to C:\Dev\obsidian-sheets\test\vault
```

- Agentic guidelines and invariants: [AGENTS.md](AGENTS.md)
- Workspace skills (auto-discovered via `.agents/skills.json`):
  - `skills/obsidian-plugin/` (vendored from `gapmiss/obsidian-plugin-skill`)
  - `skills/obsidian-sheets-dev/` (project build/deploy/QA runbook)

## License

MIT — see [LICENSE](LICENSE).
