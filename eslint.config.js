/**
 * ESLint-Flat-Config für das Monorepo.
 *
 * - Basis: ESLint- und typescript-eslint-Empfehlungen (ohne typgestützte Regeln,
 *   damit der Lauf schnell bleibt; Typprüfung übernimmt `tsc -b`).
 * - Browser-Pakete (die web-Ordner unter products) zusätzlich mit den React-Hooks-Regeln.
 * - Node-Pakete (Server, Core, Shared, Skripte) mit Node-Globals.
 * - Server- und Core-Code zusätzlich typgestützt gegen vergessene `await` (seit B3 ist jeder
 *   Datenbankzugriff asynchron; ein nicht abgewarteter Schreibzugriff liefe sonst still daneben).
 */
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/node_modules/**",
      "**/*.d.ts",
      // Vendorter Snapshot der 3D-App aus dem separaten 3DTCW-Repo. Fremder
      // Code, der hier nur mitdeployt wird - Lint-Regeln dieses Projekts
      // gelten dafuer nicht.
      "products/waidcup/web/public/tcw3d/**",
      // Werkzeug-Skripte der Claude-Skills, kein Anwendungscode.
      ".claude/skills/**",
      // Lokale Arbeitskopien von Agenten (git worktree), eigene Kopie des Repos.
      ".claude/worktrees/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: [
      "products/spielbetrieb/web/**/*.{ts,tsx}",
      "products/admin/web/**/*.{ts,tsx}",
      "products/waidcup/web/**/*.{ts,tsx}",
      "packages/tournament-ui/**/*.{ts,tsx}",
    ],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { "react-hooks": reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // Bewusst aus: Die Lade-Hooks (useResource/useAsync) und die Admin-Formulare
      // setzen State in Effects nach einem Fetch bzw. beim Seeden von Entwürfen aus
      // geladenen Daten – das idiomatische Async-Muster. Die korrektheitskritischen
      // Regeln rules-of-hooks und exhaustive-deps bleiben aktiv.
      "react-hooks/set-state-in-effect": "off",
    },
  },
  {
    files: ["products/*/server/**/*.ts", "packages/**/*.ts", "scripts/**/*.ts"],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ["products/*/server/src/**/*.ts", "packages/core/src/**/*.ts", "packages/db/src/**/*.ts"],
    ignores: ["**/*.test.ts"],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/await-thenable": "error",
    },
  },
);
