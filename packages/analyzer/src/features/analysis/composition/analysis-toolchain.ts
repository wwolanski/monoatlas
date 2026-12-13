import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

import type { WorkspaceInventory, WorkspaceProject } from "#src/features/analysis/application/ports/out/workspace-operations-port.js";
import { describeProjectCompilers } from "#src/features/analysis/infrastructure/typescript/compiler-toolchain.js";
import { describeAnalyzerRuntime } from "#src/features/repository/cache.js";
import { describePackageTool } from "#src/features/repository/workspace.js";

interface PackageTool {
  name: string;
  adapter: URL;
  binaryName?: string;
  runtimePackages: string[];
}

export interface AnalysisToolchainOptions {
  root?: string;
  inventory?: WorkspaceInventory;
  projects?: WorkspaceProject[];
}

export interface AnalysisToolchainDescription {
  node: string;
  platform: string;
  architecture: string;
  analyzer: ReturnType<typeof describeAnalyzerRuntime>["analyzer"];
  providers: (ReturnType<typeof describeProjectCompilers>[number] | ReturnType<typeof describePackageTool>)[];
  errors: { code: string; message: string }[];
}

const require = createRequire(import.meta.url);
const packageTools: PackageTool[] = [
  {
    name: "eslint",
    adapter: pathToFileURL(require.resolve("#src/features/analysis/infrastructure/eslint/workspace-lint.js")),
    runtimePackages: [
      "@boundaries/elements", "@eslint/js", "@tanstack/eslint-plugin-query", "@typescript-eslint/parser", "@typescript-eslint/types", "@typescript-eslint/utils", "@vitest/eslint-plugin",
      "eslint", "eslint-import-resolver-typescript", "eslint-plugin-boundaries", "eslint-plugin-granular-selectors", "eslint-plugin-import-x",
      "eslint-plugin-react", "eslint-plugin-react-hooks", "eslint-plugin-react-refresh", "globals", "minimatch",
      "oxlint", "oxlint-tsgolint", "typescript", "typescript-eslint",
    ],
  },
  {
    name: "knip",
    adapter: pathToFileURL(require.resolve("#src/features/analysis/infrastructure/knip/workspace-knip.js")),
    binaryName: "knip",
    runtimePackages: ["knip", "minimatch", "typescript"],
  },
];

export function describeAnalysisToolchain({ root = process.cwd(), inventory, projects = [] }: AnalysisToolchainOptions = {}): AnalysisToolchainDescription {
  root = path.resolve(root);
  const errors: AnalysisToolchainDescription["errors"] = [];
  const { manifest, analyzer } = describeAnalyzerRuntime(errors);
  const packageCache: Parameters<typeof describePackageTool>[0]["packageCache"] = new Map();
  const compilerProviders = describeProjectCompilers({ root, inventory, projects });
  if (!Array.isArray(compilerProviders)) throw new TypeError("Project compiler toolchain returned an invalid provider list.");
  const providers: AnalysisToolchainDescription["providers"] = [...compilerProviders];
  for (const tool of packageTools) providers.push(describePackageTool({ ...tool, binaryName: tool.binaryName,
    root, analyzerManifest: manifest, packageCache }));
  return { node: process.version, platform: process.platform, architecture: process.arch, analyzer, providers, errors };
}
