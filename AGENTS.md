# AGENTS.md — Obsidian Sheets

Concise operational contract for coding agents working on `obsidian-sheets` (`manifest.json` id: `sheets`).

## 1. Hard Safety Guardrails

- **Sandbox Vault Only:** Never read, modify, query, or target any Obsidian vault except `C:\Dev\obsidian-sheets\test\vault`. Always deploy via `npm.cmd run deploy:test` (path-guarded) and target only `vault="vault"` when using `Obsidian.com`.
- **Zero Data Loss:** `SheetView` must never write to disk unless `isDirty === true && canSave === true`. Corrupt or unrecognized `.sheet` files lock saving (`canSave = false`) and present a recovery UI.
- **Mobile Safe (`isDesktopOnly: false`):** Never import Node.js built-ins or Electron APIs in `src/`. Enforced by `eslint-plugin-obsidianmd` and `esbuild.config.mjs`.

## 2. Architecture & Strict Layer Boundaries

Pure logic modules under `src/model/`, `src/formula/`, `src/format/`, `src/io/`, `src/i18n/`, `src/history/`, and `src/state/` **must never import `obsidian`, `@codemirror/*`, `electron`, or `node:*`** (enforced by ESLint `no-restricted-imports`). Keep all business logic 100% unit-testable in Node via Vitest.

- `src/model/` — Versioned `.sheet` JSON schema, A1 address codec, sparse document operations, legacy FortuneSheet detection.
- `src/formula/` — Tokenizer (Unicode identifiers + `,`/`;` argument separators), recursive-descent AST parser, built-in functions, range-aware DAG recalculation, cycle detection (`#CYCLE!`), AST reference rewriting & tolerant reference extractor for live highlighting. Zero `eval()` / `new Function()`.
- `src/format/` — Cached `Intl` number/currency/percent/date formatters, custom currency formatting, and locale-aware cell input parser (including decimal-comma support).
- `src/io/` — RFC 4180 CSV, clipboard TSV, Obsidian Flavored Markdown table import/export, and multi-format exporters (`exporters.ts`: TSV, JSON, TXT, HTML, XLSX, ODS via `fflate`, and pure-TS PDF).
- `src/i18n/` — Typed translation runtime (`t()`), locale fallback chains, locale metadata (`_meta.json`), localized formula aliasing (`_formulas.json`), and 73 official Obsidian locale files (`src/i18n/locales/*.json`, deflate-packed at build time via `scripts/pack-locales-plugin.mjs`).
- `src/history/` — Bounded atomic undo/redo command stack.
- `src/state/` — `WorkbookStore` (document + formula engine + dirty state + selection + sorting + drag-and-drop move ops + border presets + selection summary stats).
- `src/views/` & `src/ui/` — Obsidian `TextFileView` (with native `onPaneMenu` + top-lane Search & Export actions) and `Component` subclasses (`VirtualGrid`, `SheetToolbar`, `Popover`, `pickers`, `FormulaBar`, `SheetTabs`, `MobileBar`, `EmbedRenderer`, `FindBar`).

## 3. Obsidian-Native UI & Runtime Policy

- **Theme & Dark Mode:** Zero hardcoded hex, `rgb()`, or `hsl()` values in `styles.css` (enforced by `scripts/check-css.mjs`). Use only Obsidian CSS variables (`--table-*`, `--background-*`, `--text-*`, `--interactive-accent*`, `--color-*-rgb`, `--font-*`). Never use `!important` or `:has()`.
- **Native Chrome:** Use Obsidian `setIcon` (Lucide), `new Menu()`, `Notice`, `Modal`, `Setting`, and sentence-case UI labels.
- **Popout & Lifecycle Safety:** Use `registerEvent()` and `registerDomEvent()`. Never assign static inline styles in TS (`obsidianmd/no-static-styles-assignment`); toggle `.os-*` CSS classes and use `setCssProps()` only for dynamic coordinates/dimensions. Use `el.instanceOf(...)` for DOM type checks, `window.setTimeout` for timers, and `el.win` / `el.doc` instead of global `window` / `document`.
- **Browser / Runtime Support:** Target Obsidian Electron Chromium + iOS Safari 16.4+ WKWebView + Android WebView (`minAppVersion: 1.6.0`). Use `@container` queries and standard `overflow: auto`; do not use volatile single-engine CSS features (e.g., `scroll-axis-lock`) or regex lookbehind.

## 4. Skills & Reference Docs

Workspace skills live in `skills/` and are registered via `.agents/skills.json`:
- `skills/obsidian-plugin/SKILL.md` — Vendored `gapmiss/obsidian-plugin-skill` (`eslint-plugin-obsidianmd` rules, accessibility, memory management, submission rules).
- `skills/obsidian-sheets-dev/SKILL.md` — Build, deploy, and sandbox Obsidian CLI QA workflow.
- Global `obsidianmd/obsidian-skills` plugin (`obsidian-cli`, `obsidian-markdown`, `json-canvas`, `obsidian-bases`) is also available for CLI and Markdown standards.

### Token Discipline

- Never read `test/vault/Stress Test Extreme.sheet`, `main.js`, `package-lock.json`, `THIRD_PARTY_*`, or the vendored plugins in `test/vault/.obsidian/plugins/`.
- Open `skills/obsidian-plugin/reference/*.md` only when the task specifically concerns that topic (e.g., ESLint setup or community submission).
- Read files over 500 lines in line ranges after locating target symbols via search.
- Run visual QA with screenshots only when explicitly requested by the user.

## 5. Verification Gate & Git Workflow

Run the full check before **every** commit (use `npm.cmd` / `npx.cmd` on Windows PowerShell):

```powershell
npm.cmd run check
```

This runs: `typecheck` -> `lint` -> `test` -> `build` -> `check:css` -> `check:i18n` -> `check:lines` -> `check:size` (core code `<= 330 KB`, total `main.js <= 460 KB`, `styles.css <= 60 KB`).
- **File-length ratchet:** `check:lines` enforces a 800-line ceiling for new `src/**/*.ts` files, with a shrinking allowlist in `scripts/check-lines.mjs`.
- **Bundle-size policy:** Raising a size limit requires a `chore(size):` commit whose body names the feature that needs it. Never raise a limit in the same commit as a feature.
- **Versioning & Changelog:** Follow SemVer `x.x.x` (`major.minor.patch`) in `package.json`, `manifest.json`, and `versions.json`, and keep `CHANGELOG.md` updated (Keep a Changelog format; `.github/workflows/release.yml` extracts the matching `## [<tag>]` section into GitHub Release notes).
- **Localization discipline:** `src/i18n/locales/en.json` is the single typed source of truth for all UI strings. Whenever adding or changing keys, run `npm.cmd run sync:i18n` and ensure all locale files pass `npm.cmd run check:i18n`. Never store localized formula names in `.sheet` files on disk — always canonicalize to English before saving.

- **Regression discipline:** Any bug fix must include a regression test in `tests/`. Enforced by `.githooks/commit-msg` on `fix:` commits; for fixes that genuinely cannot be unit-tested (e.g., pure CSS or Obsidian-only UI), add a `No-Test: <reason>` line in the commit body.
- **Commits:** Write clean, human Conventional Commits (`feat:`, `fix:`, `refactor:`, `style:`, `test:`, `docs:`, `chore:`), one logical change per commit, concise subject + brief *why* body when non-obvious.
- **Push:** Push verified feature commits to `origin` (`https://github.com/cainamaturo/obsidian-sheets`, branch `main`). Never commit `main.js`, `node_modules/`, or `test/`.
