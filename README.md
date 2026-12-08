# Sheets for Obsidian

A lightweight, Obsidian-native spreadsheet plugin designed to feel like a built-in Obsidian view. Built with zero runtime dependencies, automatic light/dark and community theme adaptation, high-performance virtual scrolling for large tables, and mobile-first touch support.

## Features

- **Obsidian-native UI:** Inherits your active theme automatically via Obsidian CSS variables (Light mode, Dark mode, Minimal, Things, Catppuccin, Nord, and more)—no theme toggles or color-inversion hacks.
- **Fast on long lists:** 2D virtualized DOM grid with prefix-sum indexing and incremental formula recalculation for thousands of rows.
- **Formulas:** Built-in zero-dependency formula engine supporting arithmetic, ranges (`A1:A500`, `B2:B`), absolute anchors (`$A$1`), cross-sheet references (`Summary!B2`), ~45 common functions (`SUM`, `SUMIF`, `AVERAGE`, `COUNT`, `COUNTIF`, `MIN`, `MAX`, `IF`, `IFERROR`, `VLOOKUP`, `XLOOKUP`, `INDEX`, `MATCH`, `ROUND`, `TODAY`, and more), and automatic reference shifting on row/column edits.
- **Practical formatting:** Column-level and cell-level number, currency, percentage, and date formatting; bold/italic/strikethrough; alignment; text wrap; frozen header rows; and theme-adaptive semantic cell highlights.
- **Hybrid file workflow:** Stores clean, sparse, diff-friendly JSON in `.sheet` files, with one-click export/import for **Markdown tables (`.md`)**, **CSV (`.csv`)**, and **TSV clipboard** interoperability with Excel and Google Sheets.
- **Markdown embeds:** Embed entire sheets or specific tabs/ranges directly inside notes with `![[expenses.sheet]]`, `![[expenses.sheet#Summary]]`, or `![[expenses.sheet#Summary!A1:D10]]`.
- **Mobile-first:** Browse-first touch navigation (no accidental keyboard popups while scrolling), 44px touch targets, formula quick-keys strip, and native Obsidian bottom-sheet menus.

## Mobile & Sync Setup (`.sheet` files)

`.sheet` files work natively on Obsidian Desktop, iOS, and Android (`isDesktopOnly: false`):

- **Obsidian Sync:** Enable **Settings → Sync → Sync all other types** on both desktop and mobile so `.sheet` files synchronize across devices.
- **iCloud / Git / Syncthing:** `.sheet` files are plain UTF-8 JSON text and sync automatically.
- Make sure the **Sheets** plugin is installed and enabled on your mobile device so tapping a `.sheet` file opens it in the spreadsheet view.

## Development

> On Windows PowerShell, use `npm.cmd` and `npx.cmd` if script execution policy blocks `npm.ps1`.

```powershell
npm.cmd install
npm.cmd run check        # typecheck + eslint + vitest + build + css & size guardrails
npm.cmd run dev          # watch mode
npm.cmd run deploy:test  # deploy strictly to C:\Dev\obsidian-sheets\test\vault
```

See [AGENTS.md](AGENTS.md) for architecture boundaries, guardrails, and contribution standards.

## License

MIT — see [LICENSE](LICENSE).
