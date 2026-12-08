# Sheets for Obsidian

A lightweight, zero-dependency, deeply Obsidian-native spreadsheet plugin. Designed to feel like a built-in Obsidian view alongside Tables, Properties, Canvas, and Bases—with fast virtual scrolling for large lists, practical formulas, automatic light/dark & community theme adaptation, and mobile-first touch support.

## Features

- **Native Obsidian aesthetic:** Uses only Obsidian CSS variables (`--table-*`, `--background-*`, `--text-*`, `--interactive-accent*`, `--color-*-rgb`), Lucide icons, and native `Menu` popovers/bottom sheets. Automatically adapts to Light mode, Dark mode, Minimal, Things, Catppuccin, Nord, and custom snippets—zero theme toggles or CSS filter hacks.
- **Fast on long lists:** 2D virtualized DOM grid with prefix-sum indexing and range-aware incremental formula recalculation handles 10,000+ rows smoothly.
- **Zero-dependency formula engine:** Arithmetic, comparisons, string concatenation (`&`), ranges (`A1:A500`, open column ranges `D2:D`), absolute anchors (`$B$7`), cross-sheet references (`Expenses!D2:D`), ~45 built-in functions, circular-reference detection (`#CYCLE!`), and automatic reference rewriting when inserting/deleting rows, columns, or renaming tabs.
- **Obsidian ecosystem integration:**
  - Clickable `[[wikilinks]]` (with hover preview) and Markdown/URL links inside cells.
  - Embed sheets directly in notes with `![[Expenses.sheet]]`, `![[Expenses.sheet#Summary]]`, or `![[Expenses.sheet#Summary!A1:C6]]` in both Reading View and Live Preview.
  - Convert any Markdown table into a `.sheet` file, or export any sheet/selection to Markdown tables (`.md`), CSV (`.csv`), or Excel/Google Sheets clipboard TSV.
  - Live selection status readout (`Sum · Avg · Count`) in the bottom bar—click to copy the sum.
  - Starter templates via Command Palette (`Create spreadsheet from template`): Blank, Expense tracker, and Monthly budget.
- **Mobile-first ergonomics:** Browse-first touch navigation (single tap selects without popping up the keyboard; double tap or **Edit** starts editing), 44 px touch targets, formula quick-keys strip (`=`, `SUM(`, `:`, `+`, `-`, `*`, `/`, `$`), safe-area insets, and long-press native bottom-sheet menus.
- **Safe file handling:** Versioned, sparse, diff-friendly JSON in `.sheet` files. Corrupt files pause autosave and display a recovery screen; legacy FortuneSheet `.sheet` files offer non-destructive one-click conversion to a new copy.

## Supported Functions

| Category | Functions |
| :--- | :--- |
| **Math & aggregation** | `SUM`, `SUMIF`, `SUMIFS`, `SUMPRODUCT`, `AVERAGE`, `AVERAGEIF`, `COUNT`, `COUNTA`, `COUNTBLANK`, `COUNTIF`, `COUNTIFS`, `MIN`, `MAX`, `MEDIAN`, `ROUND`, `ROUNDUP`, `ROUNDDOWN`, `FLOOR`, `CEILING`, `ABS`, `MOD`, `POWER`, `SQRT`, `INT`, `SIGN` |
| **Logic** | `IF`, `IFS`, `IFERROR`, `IFNA`, `AND`, `OR`, `NOT`, `XOR`, `SWITCH`, `ISBLANK`, `ISNUMBER`, `ISTEXT`, `ISERROR` |
| **Lookup** | `VLOOKUP`, `XLOOKUP`, `INDEX`, `MATCH` |
| **Text** | `CONCAT`, `CONCATENATE`, `TEXTJOIN`, `LEFT`, `RIGHT`, `MID`, `LEN`, `TRIM`, `LOWER`, `UPPER`, `PROPER`, `SUBSTITUTE`, `FIND`, `SEARCH`, `TEXT`, `VALUE` |
| **Date** | `TODAY`, `NOW`, `DATE`, `YEAR`, `MONTH`, `DAY`, `DAYS`, `DATEDIF`, `EDATE`, `EOMONTH`, `WEEKDAY` |

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Arrow keys` / `Tab` / `Shift+Tab` | Move active cell |
| `Shift+Arrow` | Extend selection range |
| `Ctrl/Cmd+Arrow` | Jump to edge of contiguous data |
| `Enter` / `F2` / double-click | Edit active cell |
| Any printable character | Replace cell and start editing |
| `Esc` | Cancel current edit |
| `Delete` / `Backspace` | Clear selected values |
| `Ctrl/Cmd+C` / `X` / `V` | Copy / cut / paste (TSV + relative formula shifting) |
| `Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z` | Undo / redo |
| `Ctrl/Cmd+B` / `Ctrl/Cmd+I` | Toggle bold / italic |
| `Ctrl/Cmd+F` | Find in active sheet |
| `Ctrl/Cmd+A` | Select entire sheet |

## Embedding Sheets in Notes

```markdown
![[Expenses.sheet]]
![[Expenses.sheet#Summary]]
![[Expenses.sheet#Summary!A1:C6]]
```

Embedded tables update automatically when the `.sheet` file changes and inherit your theme's native table styling.

## `.sheet` File Format

Spreadsheets are stored as deterministic, 2-space-indented UTF-8 JSON with sparse cell storage and column-level defaults so files stay compact and Git-friendly. See [fixtures/expenses-example.sheet](fixtures/expenses-example.sheet) for a complete example.

## Mobile & Sync Setup

`.sheet` files work natively on Obsidian Desktop, iOS, and Android (`isDesktopOnly: false`):

- **Obsidian Sync:** Enable **Settings → Sync → Sync all other types** on both desktop and mobile so `.sheet` files synchronize across devices.
- **iCloud / Git / Syncthing:** `.sheet` files are plain UTF-8 text and sync automatically.
- Ensure the **Sheets** plugin is installed and enabled on your mobile device.

## Development

> On Windows PowerShell, use `npm.cmd` and `npx.cmd` if execution policy restricts `npm.ps1`.

```powershell
npm.cmd install
npm.cmd run check        # typecheck + eslint + vitest + build + CSS & size guardrails
npm.cmd run dev          # esbuild watch mode
npm.cmd run deploy:test  # deploy strictly to C:\Dev\obsidian-sheets\test\vault
```

- Agentic guidelines and invariants: [AGENTS.md](AGENTS.md)
- Workspace skills (auto-discovered via `.agents/skills.json`):
  - `skills/obsidian-plugin/` (vendored from `gapmiss/obsidian-plugin-skill`)
  - `skills/obsidian-sheets-dev/` (project build/deploy/QA runbook)

## License

MIT — see [LICENSE](LICENSE).
