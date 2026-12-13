import { spawnSync, type SpawnSyncOptionsWithStringEncoding } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { minimatch } from "minimatch";
import ts from "typescript";

import { isJsonObject, parseJsonObject } from "#src/features/analysis/infrastructure/json/json-object.js";
import { resolveClientTesting, resolvePackageTesting } from "#src/features/architecture/index.js";
import type { ArchitectureInput, NormalizedArchitecture, ReferenceArchitecturePaths } from "#src/features/architecture/index.js";
import { DEFAULT_MONOATLAS_TSCONFIG } from "#src/features/configuration/index.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import { requiredIntegrationDependencies } from "#src/features/repository/observations.js";
import { declaredScaffoldNode } from "#src/features/repository/typescript.js";
import { getRuleControl } from "#src/features/rules/controls.js";

interface KnipResult { diagnostics: ReturnType<typeof createDiagnostic>[]; scaffoldFiles: { file: string; status: string }[] }

type Execute = (command: string, args: readonly string[], options: SpawnSyncOptionsWithStringEncoding) => {
  status: number | null;
  signal?: string | null;
  error?: Error;
  stdout: string;
  stderr: string;
};

interface Item { name?: string; specifier?: string; line?: number; col?: number }
type IssueType = keyof typeof KNIP_ISSUE_RULES | typeof KNIP_UNMAPPED_ISSUE_TYPES[number];
type Issue = { file?: string } & Partial<Record<IssueType, (Item | Item[])[]>>;
interface KnipReport { issues: Issue[] }
interface Scaffold {
  architecture?: ArchitectureInput | NormalizedArchitecture;
  paths: ReferenceArchitecturePaths;
  testing?: { client?: unknown; packages?: readonly unknown[] };
  selection?: object;
  scaffolding?: { selection?: object };
  includeRoots?: string[];
}
interface ReportOptions {
  root?: string;
  ruleControls?: object;
  ignores?: readonly string[];
  version?: string;
  scaffoldSettings?: Scaffold | null;
  includeUnmappedIssues?: boolean;
}
interface RunOptions extends Pick<ReportOptions, "root" | "ruleControls" | "ignores"> {
  config?: string;
  directory?: string | null;
  project?: string | null;
  analysis?: unknown;
  repositoryConfig?: Scaffold | null;
  onEvidence?: (value: { version: string; mode: string }) => void;
  execute?: Execute;
}

export const KNIP_NO_TSCONFIG = ".monoatlas/.monoatlas-no-tsconfig.json";

const ISSUE_GUIDANCE = Object.freeze({
  files: "Verify actual runtime and framework entrypoints. Remove the file if it has no intended consumer; retain it only with a real use or an accurately configured runtime entrypoint.",
  exports: "Remove the unused public export, keeping implementation private where needed. Preserve exports required by a verified external contract and configure its real entrypoint.",
  types: "Remove the unused type export or keep the type private to its actual consumers. Verify external type contracts before removal.",
  enumMembers: "Remove unused enum members after checking persisted values and external contracts.",
  duplicates: "Choose one canonical export for this symbol and update its consumers to use that name.",
  dependencies: "Check runtime and tooling usage, then remove the dependency if unused. Configure actual tool entrypoints when static discovery is incomplete.",
  devDependencies: "Check build and test tooling usage, then remove the dependency if unused. Configure actual tool entrypoints when static discovery is incomplete.",
  unlisted: "Declare the imported dependency in its owning package manifest, or correct an unintended import.",
  unresolved: "Correct the import target or the project's resolver configuration so it identifies an existing intended module.",
  cycles: "Break the dependency cycle by separating responsibilities or extracting a shared contract while preserving layer import directions.",
} as const);

export const KNIP_ISSUE_RULES = Object.freeze({
  files: {
    ruleId: "DEAD-001",
    capability: "project.dead-code.files",
    severity: "warning",
  },
  exports: {
    ruleId: "DEAD-002",
    capability: "project.dead-code.exports",
    severity: "warning",
  },
  types: {
    ruleId: "DEAD-003",
    capability: "project.dead-code.types",
    severity: "warning",
  },
  enumMembers: {
    ruleId: "DEAD-004",
    capability: "project.dead-code.enum-members",
    severity: "warning",
  },
  duplicates: {
    ruleId: "DEAD-005",
    capability: "project.exports.duplicates",
    severity: "warning",
  },
  dependencies: {
    ruleId: "DEPS-001",
    capability: "project.dependencies.unused",
    severity: "warning",
  },
  devDependencies: {
    ruleId: "DEPS-002",
    capability: "project.dependencies.dev-unused",
    severity: "warning",
  },
  unlisted: {
    ruleId: "DEPS-003",
    capability: "project.dependencies.unlisted",
    severity: "error",
  },
  unresolved: {
    ruleId: "DEPS-004",
    capability: "project.dependencies.unresolved",
    severity: "error",
  },
  cycles: {
    ruleId: "DEPS-005",
    capability: "project.dependencies.cycles",
    severity: "warning",
  },
} as const);

export const KNIP_UNMAPPED_ISSUE_TYPES = Object.freeze([
  "optionalPeerDependencies", "binaries", "nsExports", "nsTypes", "namespaceMembers", "catalog", "catalogReferences",
] as const);

export function resolveKnipRuntime(require = createRequire(import.meta.url)): { bin: string; version: string; } {
  const entry = require.resolve("knip");
  const packageRoot = path.resolve(path.dirname(entry), "..");
  const manifest = parseJsonObject(
    fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"),
  );
  const bin = isJsonObject(manifest.bin) ? manifest.bin.knip : manifest.bin;
  if (typeof bin !== "string" || typeof manifest.version !== "string") throw new Error("Invalid Knip package metadata.");
  return { bin: path.resolve(packageRoot, bin), version: manifest.version };
}

function isKnipReport(value: object): value is KnipReport {
  return "issues" in value && Array.isArray(value.issues) && value.issues.every(isJsonObject);
}

export function parseKnipJson(output: string): KnipReport {
  const lines = output.trim().split(/\r?\n/).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const parsed = parseJsonObject(lines[index]);
      if (isKnipReport(parsed)) return parsed;
    } catch {
      // Knip may emit non-JSON notices before its reporter output.
    }
  }
  throw new Error("Knip did not produce a valid JSON report.");
}

/** Resolve the explicit analysis scope declared for a Knip run. */
export function normalizeKnipAnalysis(value?: unknown): { production: boolean; strict: boolean; mode: string; } {
  if (value === undefined) return { production: false, strict: false, mode: "comprehensive" };
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("tools.knip.analysis must be a mapping with production and strict booleans");
  }
  for (const key of Object.keys(value)) {
    if (!["production", "strict"].includes(key)) {
      throw new TypeError(`tools.knip.analysis has unknown key "${key}"`);
    }
  }
  if (!("production" in value) || !("strict" in value) || typeof value.production !== "boolean" || typeof value.strict !== "boolean") {
    throw new TypeError("tools.knip.analysis requires production and strict booleans");
  }
  if (value.strict && !value.production) {
    throw new TypeError("tools.knip.analysis.strict requires production to be true");
  }
  return {
    production: value.production,
    strict: value.strict,
    mode: value.strict ? "strict" : value.production ? "production" : "comprehensive",
  };
}

function itemName(item: Item | Item[], issueType: string) {
  if (Array.isArray(item)) {
    return item.map((entry) => entry.name).filter(Boolean).join(" -> ");
  }
  if (issueType === "files") return item.name || "unused file";
  return item.name || item.specifier || issueType;
}

function normalizeKnipFile(root: string, file: string) {
  const normalized = file.replaceAll("\\", "/");
  const relative = path.isAbsolute(normalized)
    ? path.relative(root, normalized)
    : normalized;
  return path.posix.normalize(
    relative.replaceAll("\\", "/").replace(/^\.\//, ""),
  );
}

function isIgnoredKnipFile(file: string | null, ignores: readonly string[]) {
  if (!file || file === ".") return false;
  return ignores.some((pattern) =>
    minimatch(file, pattern, { dot: true, matchBase: false }),
  );
}

const TYPESCRIPT_SOURCE_EXTENSIONS = new Set([
  ".cjs", ".cts", ".js", ".jsx", ".mjs", ".mts", ".ts", ".tsx",
]);

function safeReadRegularFile(root: string, relativeFile: string) {
  const absoluteRoot = path.resolve(root);
  const absoluteFile = path.resolve(absoluteRoot, relativeFile);
  const relative = path.relative(absoluteRoot, absoluteFile);
  if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return null;
  }

  let current = absoluteRoot;
  try {
    if (fs.lstatSync(current).isSymbolicLink()) return null;
    const segments = relative.split(path.sep);
    for (const [index, segment] of segments.entries()) {
      current = path.join(current, segment);
      const stats = fs.lstatSync(current);
      if (stats.isSymbolicLink()) return null;
      if (index < segments.length - 1 && !stats.isDirectory()) return null;
      if (index === segments.length - 1 && !stats.isFile()) return null;
    }

    const descriptor = fs.openSync(absoluteFile, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      if (!fs.fstatSync(descriptor).isFile()) return null;
      return fs.readFileSync(descriptor, "utf8");
    } finally {
      fs.closeSync(descriptor);
    }
  } catch {
    return null;
  }
}

function sourceKind(filename: string) {
  switch (path.extname(filename).toLowerCase()) {
    case ".jsx": return ts.ScriptKind.JSX;
    case ".tsx": return ts.ScriptKind.TSX;
    case ".js":
    case ".cjs":
    case ".mjs": return ts.ScriptKind.JS;
    default: return ts.ScriptKind.TS;
  }
}

function isCommentOnlySource(root: string, file: string) {
  if (!TYPESCRIPT_SOURCE_EXTENSIONS.has(path.extname(file).toLowerCase())) return false;
  const sourceText = safeReadRegularFile(root, file);
  if (sourceText === null) return false;
  const source = ts.createSourceFile(
    file,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    sourceKind(file),
  );
  return "parseDiagnostics" in source && Array.isArray(source.parseDiagnostics) && source.parseDiagnostics.length === 0 && source.statements.length === 0;
}

export function normalizeKnipReport(
  report: KnipReport,
  {
    root = process.cwd(),
    ruleControls = {},
    ignores = [],
    version = "unknown",
    scaffoldSettings = null,
    includeUnmappedIssues = false,
  }: ReportOptions = {},
): KnipResult {
  const diagnostics = [];
  const scaffoldFiles = [];
  const integrationDependencies = scaffoldSettings?.architecture
    ? requiredIntegrationDependencies({ root, architecture: scaffoldSettings.architecture, paths: scaffoldSettings.paths })
    : new Map<string, Set<string>>();
  const testingDependencies = new Map<string, Set<string>>();
  if (scaffoldSettings?.testing) {
    const { testing, paths } = scaffoldSettings;
    const plans = [
      ...(Object.hasOwn(testing, "client") ? [resolveClientTesting(paths, testing.client)] : []),
      ...(testing.packages ?? []).map((entry) => resolvePackageTesting(paths, entry)),
    ];
    for (const plan of plans) testingDependencies.set(path.resolve(root, plan.manifest), new Set(Object.keys(plan.dependencies)));
  }
  for (const entry of report.issues ?? []) {
    for (const issueType of Object.keys(KNIP_ISSUE_RULES) as (keyof typeof KNIP_ISSUE_RULES)[]) {
      const metadata = KNIP_ISSUE_RULES[issueType];
      const values = entry[issueType];
      if (!Array.isArray(values)) continue;
      const control = getRuleControl(ruleControls, metadata.ruleId);
      if (!control.enabled) continue;
      const severity = control.severity ?? metadata.severity;

      for (const item of values) {
        const locationItem = Array.isArray(item) ? item[0] : item;
        const file = entry.file ? normalizeKnipFile(root, entry.file) : null;
        if (issueType === "dependencies" && file && !Array.isArray(item) && item?.name &&
            integrationDependencies.get(path.resolve(root, file))?.has(item.name)) continue;
        if (issueType === "devDependencies" && file && !Array.isArray(item) && item?.name &&
            testingDependencies.get(path.resolve(root, file))?.has(item.name)) continue;
        if (isIgnoredKnipFile(file, ignores)) continue;
        if (
          file &&
          !isRuleEnabled(ruleControls, metadata.ruleId, file, { root })
        ) {
          continue;
        }
        if (
          issueType === "files" &&
          file &&
          scaffoldSettings &&
          declaredScaffoldNode(path.resolve(root, file), { root, ...scaffoldSettings }) &&
          isCommentOnlySource(root, file)
        ) {
          scaffoldFiles.push({ file, status: "awaiting-implementation" });
          continue;
        }
        const name = itemName(item, issueType);
        diagnostics.push(
          createDiagnostic({
            ruleId: metadata.ruleId,
            capability: metadata.capability,
            provider: { id: "knip", rule: issueType, version },
            severity,
            certainty: "static-approximation",
            message: `Knip reported ${issueType}: ${name}. ${ISSUE_GUIDANCE[issueType]}`,
            ...(file
              ? {
                  location: {
                    file,
                    ...(locationItem?.line ? { line: locationItem.line } : {}),
                    ...(locationItem?.col ? { column: locationItem.col } : {}),
                  },
                }
              : {}),
            evidence: { issueType, item },
            fix: {
              available: ["dependencies", "exports", "types", "files"].includes(
                issueType,
              ),
              automatic: false,
            },
          }),
        );
      }
    }
    if (includeUnmappedIssues) {
      for (const issueType of KNIP_UNMAPPED_ISSUE_TYPES) {
        const values = entry[issueType];
        if (!Array.isArray(values)) continue;
        const file = entry.file ? normalizeKnipFile(root, entry.file) : null;
        if (isIgnoredKnipFile(file, ignores)) continue;
        for (const item of values) {
          const locationItem = Array.isArray(item) ? item[0] : item;
          const name = itemName(item, issueType);
          diagnostics.push(createDiagnostic({
            ruleId: `knip/${issueType}`,
            capability: `knip.${issueType}`,
            provider: { id: "knip", rule: issueType, version },
            severity: "error",
            certainty: "static-approximation",
            ...(file ? { location: { file,
              ...(locationItem?.line ? { line: locationItem.line } : {}),
              ...(locationItem?.col ? { column: locationItem.col } : {}) } } : {}),
            message: `Knip reported ${issueType}: ${name}. Review the provider finding and update the project or its Knip configuration.`,
            evidence: { issueType, item },
            fix: { available: false, automatic: false },
          }));
        }
      }
    }
  }
  return { diagnostics, scaffoldFiles };
}

export function runKnip({
  root = process.cwd(),
  config = ".monoatlas/knip.json",
  directory = null,
  project = DEFAULT_MONOATLAS_TSCONFIG,
  analysis,
  ruleControls = {},
  ignores = [],
  repositoryConfig = null,
  onEvidence = () => {},
  execute = spawnSync,
}: RunOptions = {}): KnipResult {
  const enabledIssueTypes = Object.entries(KNIP_ISSUE_RULES)
    .filter(([, metadata]) =>
      isRuleEnabled(ruleControls, metadata.ruleId, undefined, { root }),
    )
    .map(([issueType]) => issueType);
  if (enabledIssueTypes.length === 0) return { diagnostics: [], scaffoldFiles: [] };

  const runtime = resolveKnipRuntime();
  const configPath = path.resolve(root, config);
  if (!fs.existsSync(configPath)) {
    throw new Error(
      `Knip config "${config}" could not be found at "${configPath}". ` +
        "Set tools.knip.config to an existing repository-relative file.",
    );
  }
  const args = [
    runtime.bin,
    "--reporter",
    "json",
    "--no-progress",
    "--include",
    enabledIssueTypes.join(","),
  ];
  const analysisScope = normalizeKnipAnalysis(analysis);
  if (analysisScope.strict) args.push("--strict");
  else if (analysisScope.production) args.push("--production");
  // A monorepo may keep package.json and node_modules below the repository
  // root. Run Knip from that package when init detected one, while keeping
  // repository-relative config and project paths explicit.
  if (directory) args.push("--directory", directory);
  // In workspaces, Knip resolves its default tsconfig independently for each
  // workspace. A single --tsConfig path is joined to every workspace path,
  // so `client/tsconfig.json` would incorrectly become
  // `client/client/tsconfig.json` for the frontend and an invalid path for
  // sibling packages. `auto` therefore leaves tsconfig discovery to Knip.
  // An explicit null still uses the sentinel file for non-TypeScript mode.
  if (project !== "auto") {
    args.push("--tsConfig", project ?? KNIP_NO_TSCONFIG);
  }
  args.push("--config", configPath);
  const result = execute(process.execPath, args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) throw result.error;
  if (result.signal || (result.status !== 0 && result.status !== 1)) {
    const failure =
      result.stderr ||
      result.stdout ||
      (result.signal
        ? `Knip failed with signal ${result.signal}`
        : `Knip failed with exit code ${result.status}`);
    throw new Error(failure.trim());
  }
  let report;
  try {
    report = parseKnipJson(result.stdout ?? "");
  } catch (error) {
    if (result.status === 1) {
      throw new Error((result.stderr || result.stdout || "Knip failed").trim());
    }
    throw error;
  }
  const scaffoldSettings = repositoryConfig
    ? {
      architecture: repositoryConfig.architecture,
      paths: repositoryConfig.paths,
      testing: repositoryConfig.testing,
      selection: repositoryConfig.scaffolding?.selection ?? { excluded: [], examples: [] },
      includeRoots: (["packages", "tests"] as const).filter((role) => repositoryConfig.paths[role] !== null),
    }
    : null;
  onEvidence({ version: runtime.version, mode: analysisScope.mode });
  return normalizeKnipReport(report, {
    root,
    ruleControls,
    ignores,
    version: runtime.version,
    scaffoldSettings,
  });
}
