import path from "node:path";

import { describeAnalyzerRuntime } from "#src/infrastructure/repository/analyzer-runtime.js";
import { describePackageTool } from "#src/infrastructure/repository/package-toolchain.js";
import { describeProjectCompilers } from "#src/infrastructure/typescript/compiler-toolchain.js";

const packageTools = [
  {
    name: "eslint",
    adapter: new URL("../infrastructure/eslint/workspace-lint.js", import.meta.url),
    runtimePackages: [
      "@boundaries/elements", "@eslint/js", "@tanstack/eslint-plugin-query", "@typescript-eslint/parser", "@vitest/eslint-plugin",
      "eslint", "eslint-import-resolver-typescript", "eslint-plugin-boundaries", "eslint-plugin-granular-selectors", "eslint-plugin-import-x",
      "eslint-plugin-react", "eslint-plugin-react-hooks", "eslint-plugin-react-refresh", "globals", "minimatch",
      "oxlint", "oxlint-tsgolint", "typescript", "typescript-eslint",
    ],
  },
  {
    name: "knip",
    adapter: new URL("../infrastructure/knip/workspace-knip.js", import.meta.url),
    binaryName: "knip",
    runtimePackages: ["knip", "minimatch", "typescript"],
  },
];

export function describeAnalysisToolchain({ root = process.cwd(), inventory, projects = [] } = {}) {
  root = path.resolve(root);
  const errors = [];
  const { manifest, analyzer } = describeAnalyzerRuntime(errors);
  const packageCache = new Map();
  const providers = [
    ...describeProjectCompilers({ root, inventory, projects }),
    ...packageTools.map((tool) => describePackageTool({ ...tool, root, analyzerManifest: manifest, packageCache })),
  ];
  return { node: process.version, platform: process.platform, architecture: process.arch, analyzer, providers, errors };
}
