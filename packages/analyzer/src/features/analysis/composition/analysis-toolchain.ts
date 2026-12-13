import path from "node:path";

import type { WorkspaceInventory, WorkspaceProject } from "#src/features/analysis/application/workspace-contracts.js";
import { describeProjectCompilers } from "#src/features/analysis/infrastructure/adapters/out/typescript/compiler-toolchain.js";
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
  analyzer: unknown;
  providers: unknown[];
  errors: unknown[];
}

const packageTools: PackageTool[] = [
  {
    name: "eslint",
    adapter: new URL("../infrastructure/adapters/out/eslint/workspace-lint.js", import.meta.url),
    runtimePackages: [
      "@boundaries/elements", "@eslint/js", "@tanstack/eslint-plugin-query", "@typescript-eslint/parser", "@vitest/eslint-plugin",
      "eslint", "eslint-import-resolver-typescript", "eslint-plugin-boundaries", "eslint-plugin-granular-selectors", "eslint-plugin-import-x",
      "eslint-plugin-react", "eslint-plugin-react-hooks", "eslint-plugin-react-refresh", "globals", "minimatch",
      "oxlint", "oxlint-tsgolint", "typescript", "typescript-eslint",
    ],
  },
  {
    name: "knip",
    adapter: new URL("../infrastructure/adapters/out/knip/workspace-knip.js", import.meta.url),
    binaryName: "knip",
    runtimePackages: ["knip", "minimatch", "typescript"],
  },
];

const describeProjectCompilersTyped = describeProjectCompilers as (input: {
  root: string;
  inventory: WorkspaceInventory | undefined;
  projects: WorkspaceProject[];
}) => unknown;
const describeAnalyzerRuntimeTyped = describeAnalyzerRuntime as (errors: unknown[]) => { manifest: unknown; analyzer: unknown };
const describePackageToolTyped = describePackageTool as (input: {
  name: string;
  adapter: URL;
  binaryName: string | undefined;
  runtimePackages: string[];
  root: string;
  analyzerManifest: unknown;
  packageCache: Map<string, unknown>;
}) => unknown;

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

export function describeAnalysisToolchain({ root = process.cwd(), inventory, projects = [] }: AnalysisToolchainOptions = {}): AnalysisToolchainDescription {
  root = path.resolve(root);
  const errors: unknown[] = [];
  const { manifest, analyzer } = describeAnalyzerRuntimeTyped(errors);
  const packageCache = new Map<string, unknown>();
  const compilerProviders: unknown = describeProjectCompilersTyped({ root, inventory, projects });
  if (!isUnknownArray(compilerProviders)) throw new TypeError("Project compiler toolchain returned an invalid provider list.");
  const providers: unknown[] = [...compilerProviders];
  for (const tool of packageTools) providers.push(describePackageToolTyped({ ...tool, binaryName: tool.binaryName,
    root, analyzerManifest: manifest, packageCache }));
  return { node: process.version, platform: process.platform, architecture: process.arch, analyzer, providers, errors };
}
