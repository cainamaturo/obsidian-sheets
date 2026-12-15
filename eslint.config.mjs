import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

export default defineConfig([
  globalIgnores([
    "node_modules/**",
    "main.js",
    "test/**",
    "skills/**",
    "scripts/**",
    "fixtures/**",
    "esbuild.config.mjs",
    "version-bump.mjs",
    "vitest.config.ts",
    "eslint.config.mjs",
  ]),
  ...obsidianmd.configs.recommended,
  {
    files: ["src/**/*.ts", "tests/**/*.ts"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "obsidianmd/ui/sentence-case": [
        "warn",
        {
          enforceCamelCaseLower: true,
          acronyms: ["CSV", "TSV", "JSON", "MD", "URL", "ID", "SUM", "AVG"],
        },
      ],
    },
  },
  // Enforce pure-logic layer boundary: zero obsidian or CodeMirror imports.
  {
    files: [
      "src/model/**/*.ts",
      "src/formula/**/*.ts",
      "src/format/**/*.ts",
      "src/io/**/*.ts",
      "src/i18n/**/*.ts",
      "src/history/**/*.ts",
      "src/state/**/*.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "obsidian",
              message:
                "Pure logic modules must not import 'obsidian'. Keep them testable without Obsidian.",
            },
          ],
          patterns: [
            {
              group: ["@codemirror/*", "electron", "node:*"],
              message:
                "Pure logic modules must stay runtime-agnostic and dependency-free.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/**/*.ts", "tests/**/*.ts"],
    ignores: ["src/obsidian/internals.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "TSAsExpression > TSAsExpression[typeAnnotation.type='TSUnknownKeyword']",
          message:
            "Double casts are only allowed in src/obsidian/internals.ts.",
        },
      ],
    },
  },
  {
    files: ["manifest.json"],
    rules: {
      "obsidianmd/validate-manifest": ["error", { checkId: true }],
    },
  },
]);
