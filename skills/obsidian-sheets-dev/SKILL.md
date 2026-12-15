---
name: obsidian-sheets-dev
description: Project-specific development, testing, sandbox deployment, and Obsidian CLI QA runbook for the obsidian-sheets plugin. Use when building, testing, deploying to the sandbox test vault, or verifying UI changes in Obsidian.
---

# Obsidian Sheets Development Runbook

## Safety Rule (Non-Negotiable)

- **NEVER** read, write, query, or run `Obsidian.com` / `obsidian` commands against any vault outside `C:\Dev\obsidian-sheets\test\vault`.
- Deployment must go through `npm.cmd run deploy:test`, which enforces a hardcoded path guard inside `test/vault/.obsidian/plugins/sheets/`.

## Windows PowerShell Commands

PowerShell execution policy blocks `npm.ps1` and `npx.ps1`. Always use `.cmd` wrappers:

```powershell
npm.cmd run check          # Full gate: typecheck + lint + test + build + check:css + check:i18n + check:lines + check:size
npm.cmd run test           # Vitest unit & benchmark suite
npm.cmd run lint           # ESLint (eslint-plugin-obsidianmd + layer boundaries)
npm.cmd run build          # Production esbuild bundle -> main.js
npm.cmd run deploy:test    # Copy main.js, manifest.json, styles.css to test/vault ONLY
```

## Live Sandbox Vault QA (Obsidian CLI)

On Windows, invoke `Obsidian.com` (console wrapper) rather than `Obsidian.exe`. Ensure `C:\Dev\obsidian-sheets\test\vault` is open and explicitly target it with `vault="vault"` as the **first** argument:

```powershell
Obsidian.com vault="vault" dev:debug on
Obsidian.com vault="vault" plugin:reload id=sheets
Obsidian.com vault="vault" dev:errors
Obsidian.com vault="vault" dev:console level=error
```

Visual checks (always inspect screenshots after UI edits):

```powershell
Obsidian.com vault="vault" dev:screenshot
Obsidian.com vault="vault" dev:mobile on
Obsidian.com vault="vault" dev:screenshot
Obsidian.com vault="vault" dev:mobile off
```

## Regression Rule

1. Every bug fix starts with a failing unit test in `tests/`.
2. Run `npm.cmd run check` and confirm zero errors and zero warnings before committing.
3. Keep bundle and CSS sizes within the budgets in `scripts/check-size.mjs`.
