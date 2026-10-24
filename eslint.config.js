import js from "@eslint/js";
import globals from "globals";
import { fileURLToPath } from "node:url";
import { packageLayerBoundaries } from "./packages/analyzer/src/infrastructure/eslint/rules/architecture/package-boundaries.js";

// The Node package has no UI layer. Use the standard package import policy here;
// check:architecture validates its actual directories, owners and public facades.
const analyzerSettings = {
  root: fileURLToPath(new URL(".", import.meta.url)),
  paths: { packages: "packages" },
  packagePolicy: { packages: { "packages/analyzer": { layout: "layered" } } },
};

export default [
  { ignores: ["**/node_modules/**", "**/dist/**", "**/coverage/**", "packages/analyzer/tests/fixtures/**"] },
  {
    ...js.configs.recommended,
    files: ["packages/**/*.{js,mjs}", "scripts/**/*.mjs", "tests/**/*.js", "*.config.js", ".repoatlas/**/*.js"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: globals.node },
  },
  {
    files: ["packages/analyzer/src/**/*.{js,mjs}"],
    plugins: { local: { rules: { "package-layer-boundaries": packageLayerBoundaries } } },
    settings: { repoatlas: analyzerSettings },
    rules: { "local/package-layer-boundaries": "error" },
  },
];
