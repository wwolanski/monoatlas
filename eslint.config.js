import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["**/node_modules/**", "**/dist/**", "**/coverage/**", "packages/analyzer/tests/fixtures/**"] },
  {
    ...js.configs.recommended,
    files: ["packages/**/*.{js,mjs}", "scripts/**/*.mjs", "tests/**/*.js", "*.config.js", ".repoatlas/index.js"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: globals.node },
  },
];
