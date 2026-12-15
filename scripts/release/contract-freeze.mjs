import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { architectureDecisionCatalog, applicationsConfigSchema, architectureConfigSchema, getHttpRuntimeOptionsDefinition, repositoryConfigSchema, repositoryModelCatalog, repositoryModelConfigSchema, resolveRuleApplications, testingSystemCatalog } from "@monoatlas/analyzer/architecture";
import { lintMessageRegistry, collectRuleDefinitions } from "@monoatlas/analyzer/registry";
import { contractBaselinePath } from "./baseline-paths.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const manifestFields = ["name", "version", "type", "main", "types", "exports", "imports", "bin", "files", "engines"];

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

function stableStringify(value) {
  return `${JSON.stringify(stable(value), null, 2)}\n`;
}

function readJson(filename) {
  try {
    return JSON.parse(fs.readFileSync(filename, "utf8"));
  } catch (error) {
    throw new Error(`Cannot read contract-freeze JSON ${filename}: ${error.message}`, { cause: error });
  }
}

function manifestProjection(manifest, packageName) {
  const result = Object.fromEntries(manifestFields
    .filter((field) => Object.hasOwn(manifest, field))
    .map((field) => [field, manifest[field]]));
  if (packageName === "@monoatlas/cli") {
    result.analyzerDependency = manifest.dependencies?.["@monoatlas/analyzer"] ?? null;
  }
  return result;
}

function manifestTargets(value, targets = []) {
  if (typeof value === "string") targets.push(value);
  else if (value && typeof value === "object") {
    for (const child of Object.values(value)) manifestTargets(child, targets);
  }
  return targets;
}

function localDeclarationTarget(packageRoot, relativeTarget) {
  const absolute = path.resolve(packageRoot, relativeTarget);
  const relative = path.relative(packageRoot, absolute);
  if (relative.startsWith("..") || path.isAbsolute(relative)) return null;
  if (/\.d\.[cm]?ts$/i.test(absolute)) return fs.existsSync(absolute) ? absolute : null;
  const candidates = [absolute.replace(/\.([cm]?)js$/i, ".d.$1ts"), `${absolute}.d.ts`, path.join(absolute, "index.d.ts")];
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

function declarationClosure(packageRoot, initialTargets) {
  const pending = initialTargets.map((target) => localDeclarationTarget(packageRoot, target)).filter(Boolean);
  const found = new Set();
  while (pending.length) {
    const filename = pending.pop();
    if (found.has(filename)) continue;
    found.add(filename);
    const source = fs.readFileSync(filename, "utf8");
    for (const match of source.matchAll(/(?:from\s*|import\s*\(?\s*)["']([^"']+)["']/g)) {
      const specifier = match[1];
      if (!specifier.startsWith(".") && !/^#(?:src|cli)\//.test(specifier)) continue;
      const imported = specifier.startsWith("#")
        ? path.resolve(packageRoot, "dist", specifier.slice(5))
        : path.resolve(path.dirname(filename), specifier);
      const target = localDeclarationTarget(packageRoot, path.relative(packageRoot, imported));
      if (!target) throw new Error(`Missing declaration for ${specifier} from ${filename}`);
      pending.push(target);
    }
  }
  return [...found].sort();
}

function readPublicFiles(root, packageRelativeRoot, manifest) {
  const packageRoot = path.join(root, packageRelativeRoot);
  const targets = [
    ...manifestTargets(manifest.exports),
    ...manifestTargets(manifest.bin),
    ...(typeof manifest.main === "string" ? [manifest.main] : []),
  ];
  const absoluteTargets = [...new Set(targets)].map((target) => path.resolve(packageRoot, target));
  const declarations = declarationClosure(packageRoot, targets);
  const absoluteFiles = new Set([...absoluteTargets, ...declarations]);
  const files = {};
  for (const filename of [...absoluteFiles].sort()) {
    const relative = path.relative(root, filename).split(path.sep).join("/");
    if (!fs.existsSync(filename) || !fs.statSync(filename).isFile()) {
      throw new Error(`Public manifest target does not exist: ${relative}`);
    }
    const content = fs.readFileSync(filename, "utf8").replaceAll("\r\n", "\n");
    files[relative] = content;
  }
  return files;
}

function declarationApiVersions(publicFiles) {
  const versions = new Set();
  for (const [filename, source] of Object.entries(publicFiles)) {
    if (!/\.d\.[cm]?ts$/i.test(filename)) continue;
    for (const [, version] of source.matchAll(/apiVersion\s*:\s*["']([^"']+)["']/g)) {
      if (version) versions.add(version);
    }
  }
  return [...versions].sort();
}

function projectRegistry(registry) {
  const applications = resolveRuleApplications();
  const appsByRule = new Map();
  for (const application of applications.applications) {
    const entries = appsByRule.get(application.ruleId) ?? [];
    entries.push({
      id: application.id,
      applicability: application.applicability,
      parameters: application.parameters,
      unresolvedInputs: application.unresolvedInputs.map(({ path: inputPath, role }) => ({ path: inputPath, role })),
    });
    appsByRule.set(application.ruleId, entries);
  }
  const definitions = collectRuleDefinitions(registry)
    .map(({ category, name, definition }) => ({ category, name, definition }))
    .sort((left, right) => left.definition.code.localeCompare(right.definition.code, "en"));
  const projectValidations = definitions.filter(({ definition }) => definition.kind === "project-validation");
  if (projectValidations.length !== 1 || projectValidations[0].definition.code !== "TYPECHECK-001") {
    throw new Error("Contract freeze requires TYPECHECK-001 to be the only project-validation ID.");
  }
  return definitions.map(({ category, name, definition }) => ({
    category,
    name,
    id: definition.code,
    kind: definition.kind,
    family: definition.family,
    subject: definition.subject,
    description: definition.summary,
    rationale: definition.reason,
    details: definition.details,
    remediation: definition.fix,
    capability: definition.capability,
    certainty: definition.certainty,
    provider: definition.provider,
    tags: definition.tags,
    defaultSeverity: definition.defaultSeverity,
    activation: {
      inputs: definition.configuration.inputs,
      architecture: definition.configuration.architecture,
      applications: (appsByRule.get(definition.code) ?? []).sort((a, b) => a.id.localeCompare(b.id, "en")),
    },
    params: {
      parametersSchema: definition.parametersSchema,
      optionsSchema: definition.configuration.optionsSchema,
    },
    executors: definition.executors,
  }));
}

// This gate detects public contract drift. It does not prove rule semantics or formal R11 closure.
export function buildContractSnapshot({ root = repositoryRoot, registry = lintMessageRegistry } = {}) {
  const packages = {};
  for (const [packageName, relativeRoot] of [
    ["@monoatlas/analyzer", "packages/analyzer"],
    ["@monoatlas/cli", "packages/cli"],
  ]) {
    const manifest = readJson(path.join(root, relativeRoot, "package.json"));
    packages[packageName] = {
      manifest: manifestProjection(manifest, packageName),
      publicFiles: readPublicFiles(root, relativeRoot, manifest),
    };
  }
  const publicDeclarations = packages["@monoatlas/analyzer"].publicFiles;
  return stable({
    format: "monoatlas.contract-freeze/v1",
    packages,
    catalogs: {
      testingSystem: testingSystemCatalog,
      seedRuntime: readJson(path.join(root, "packages/analyzer/dist/features/architecture/domain/seed-runtime-catalog.json")),
      serverRuntime: readJson(path.join(root, "packages/analyzer/dist/features/architecture/domain/server-runtime-catalog.json")),
      systemIntegration: readJson(path.join(root, "packages/analyzer/dist/features/architecture/domain/system-integration-catalog.json")),
      httpRuntime: getHttpRuntimeOptionsDefinition(),
    },
    schemas: {
      architectureConfigSchema,
      applicationsConfigSchema,
      repositoryConfigSchema,
      repositoryModelConfigSchema,
    },
    modelVersions: {
      declaredInPublicTypes: declarationApiVersions(publicDeclarations),
      runtime: {
        analysis: "monoatlas.analysis/v2",
        agentContext: "monoatlas.agent-context/v1",
        analysisComparison: "monoatlas.analysis-comparison/v1",
        analysisSkip: "monoatlas.analysis-skip/v1",
        analysisPolicy: "monoatlas.analysis-policy/v1",
        execution: "monoatlas.execution/v2",
        runEvent: "monoatlas.run-event/v1",
        runFinal: "monoatlas.run-final/v1",
        runIpc: "monoatlas.run-ipc/v1",
        ruleInspectionV3: "monoatlas.rule-inspection/v3",
        cliRuleInspectionV4: "monoatlas.rule-inspection/v4",
        cliRuleDiscovery: "monoatlas.rule-discovery/v3",
        cliOutputOverview: "monoatlas.output-overview/v1",
        cliOutputFile: "monoatlas.output-file/v1",
        cliOutputPage: "monoatlas.output-page/v1",
        repositoryPathInspection: "monoatlas.repository-path-inspection/v1",
        repositoryModel: "monoatlas.repository-model/v1",
        repositoryDesign: "monoatlas.repository-design/v2",
        changePlan: "monoatlas.change-plan/v3",
        planValidation: "monoatlas.plan-validation/v1",
        workspaceAnalysisScope: "monoatlas.workspace-analysis-scope/v1",
        architectureOptions: "monoatlas.architecture-options/v1",
        testingSystem: "monoatlas.testing-system/v1",
        testingSystemV2: "monoatlas.testing-system/v2",
        testingSystemV3: "monoatlas.testing-system/v3",
        testingInspection: "monoatlas.testing-inspection/v1",
        testDiscovery: "monoatlas.test-discovery/v1",
        testRun: "monoatlas.test-run/v1",
        testImport: "monoatlas.test-import/v1",
        testGate: "monoatlas.test-gate/v1",
        testBridge: "monoatlas.test-bridge/v1",
      },
      architectureCatalog: architectureDecisionCatalog.version,
      repositoryModelCatalog: repositoryModelCatalog.version,
    },
    registry: projectRegistry(registry),
  });
}

export function compareContractBaseline(snapshot, baselinePath) {
  const baseline = readJson(baselinePath);
  return stableStringify(snapshot) === stableStringify(baseline);
}

export function checkContractBaseline(snapshot, baselinePath) {
  if (!compareContractBaseline(snapshot, baselinePath)) {
    throw new Error(`Public contract drift detected in ${baselinePath}. Review the change, then run with --write to update the reviewed baseline.`);
  }
  return true;
}

export function writeContractBaseline(snapshot, baselinePath) {
  fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
  fs.writeFileSync(baselinePath, stableStringify(snapshot));
}

export function runContractFreeze(args = process.argv.slice(2), root = repositoryRoot) {
  if (args.length > 1 || args.some((argument) => argument !== "--write")) {
    throw new Error("Usage: node scripts/release/contract-freeze.mjs [--write]");
  }
  const baselinePath = path.join(root, contractBaselinePath);
  const snapshot = buildContractSnapshot({ root });
  if (args[0] === "--write") {
    writeContractBaseline(snapshot, baselinePath);
    return "Wrote reviewed contract candidate baseline.";
  }
  checkContractBaseline(snapshot, baselinePath);
  return "Public contract matches the candidate baseline.";
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(runContractFreeze());
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
