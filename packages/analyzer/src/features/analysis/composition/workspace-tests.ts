import path from "node:path";

import type { ProviderContext, ProviderOutput, Rules } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { checkClientTesting } from "#src/features/analysis/composition/operations/client-testing.js";
import { checkTestOnlyPublicExports } from "#src/features/analysis/composition/operations/test-only-public-exports.js";
import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import type { ConsumerRole } from "#src/features/analysis/domain/test-only-public-export.types.js";
import {
  clientTestingCatalog, featurePublicEntryPaths, packageFeatureEntries, packageFeatureRoot, resolveClientTesting, resolvePackageTesting, resolveTestingSystem,
  type RepositoryModel, type TestingSystemModel,
} from "#src/features/architecture/index.js";
import { isIgnoredPath } from "#src/features/configuration/index.js";
import { classifyTestFile } from "#src/features/repository/observations.js";
import { getRuleControl, isRuleExcepted } from "#src/features/rules/controls.js";
import { clientStageExecutors } from "#src/features/rules/index.js";

type Workspace = RepositoryModel["applications"][number] | RepositoryModel["packages"][number];
type Plan = Extract<NonNullable<Parameters<typeof checkClientTesting>[1]>, { internal: true }>["plan"];
interface OwnerContext {
  input: ProviderContext;
  workspace: Workspace;
  rules: Rules;
  system?: TestingSystemModel;
  output: ProviderOutput;
}

function record({ output, rules, workspace }: OwnerContext, ruleId: string, rule: string,
  paths: string[], description: string, fallback: ExecutionRecord["status"] = "unknown") {
  const targets = [...new Set(paths)];
  const active = targets.filter((file) => !isRuleExcepted(rules, ruleId, file));
  const status = !getRuleControl(rules, ruleId).enabled ? "disabled" :
    active.length ? "completed" : targets.length ? "excepted" : fallback;
  output.execution.push({ owner: workspace.owner, ...createExecutionRecord({
    executor: { provider: "monoatlas", integration: "native", rule }, ruleId, status,
    scope: { kind: "paths", paths: status === "completed" ? active : targets,
      coverage: status === "completed" ? "observed" : "unknown", description },
  }) });
}

function publicEntries({ input, workspace, rules }: OwnerContext) {
  if ("units" in workspace) {
    const configured = getRuleControl(rules, "BOUNDARY-007").options.entrypoints;
    const entries = workspace.architecture?.profile === "module-layered" ? [workspace.architecture.entries.public] :
      Array.isArray(configured) ? configured : undefined;
    return workspace.units.flatMap((unit) => featurePublicEntryPaths(unit.path, entries)
      .map((filename) => ({ filename, feature: unit.id })));
  }
  const node = input.inventory.nodes.find((entry) => entry.id === workspace.workspaceId);
  const manifest = node?.manifest;
  const privatePackage = manifest && "private" in manifest && manifest.private === true;
  if (!workspace.policy.enabled || workspace.contract?.distribution === "publishable" ||
      (!privatePackage && workspace.contract?.distribution !== "source")) return [];
  const published = new Set([...workspace.policy.sourceEntrypoints,
    ...Object.values(workspace.contract?.entries ?? {}).map(({ source }) => source)]);
  return Object.keys(workspace.policy.features ?? {}).flatMap((feature) => packageFeatureEntries(workspace.policy, feature)
    .filter((entry) => !published.has(entry)).map((entry) => ({ filename: path.posix.join(workspace.root, entry), feature })));
}

function consumerRole(context: OwnerContext, file: string, fromWorkspaceId?: string | null): ConsumerRole {
  const { system, input: { config, root } } = context;
  const workspace = [...config.model.applications, ...config.model.packages]
    .find((owner) => owner.workspaceId === fromWorkspaceId) ?? context.workspace;
  const source = "units" in workspace ? workspace.paths.source : path.posix.join(workspace.root, "src");
  const features = "units" in workspace ? workspace.paths.units :
    path.posix.join(workspace.root, packageFeatureRoot(workspace.policy.layers) ?? "src/features");
  const tests = "units" in workspace ? workspace.paths.tests : path.posix.join(workspace.root, "tests");
  const testing = config.tooling.testing as { roots?: readonly { path: string; ownership: string }[] } | undefined;
  const roots = [...testing?.roots ?? []];
  if (!roots.some((entry) => entry.path === tests)) roots.push({ path: tests, ownership: "mirrored" });
  const classification = classifyTestFile(file, { root, testingSystem: system, paths: { source, features, tests },
    testing: { ...testing, roots } }, root);
  if (!classification) return "production";
  return classification.kind === "module" ? "module-test" : "external-test";
}

function checkPublicExports(context: OwnerContext) {
  const { input: { root, inventory, graph, config }, output, rules, workspace } = context;
  const files = new Set(inventory.files.filter((file) => file.workspaceId === workspace.workspaceId).map((file) => file.path));
  const candidates = publicEntries(context);
  const entries = candidates.filter(({ filename }) => files.has(filename));
  const complete = !config.model.unmanaged.length && !inventory.issues.length && !graph.errors.length && !graph.unknown.length && !graph.prerequisites.length &&
    !graph.edges.some((edge) => edge.status === "unknown" || edge.status === "unresolved" || edge.status === "missing-artifact");
  if (!entries.length || !complete) {
    record(context, "TEST-002", "test-only-public-export", [], !entries.length
      ? "No observable internal module entrypoint." : "Consumer graph is incomplete. Test-only usage cannot be established.",
    !candidates.length ? "not-applicable" : "unknown");
    return;
  }
  const paths = new Set(entries.map(({ filename }) => filename));
  const edges = graph.edges.flatMap((edge) => {
    const target = edge.sourceTarget ?? edge.target;
    if (!target || !edge.path || !paths.has(target) || edge.status !== "resolved") return [];
    return [{ path: edge.path, target, names: edge.importedNames, role: consumerRole(context, edge.path, edge.fromWorkspaceId) }];
  });
  output.diagnostics.push(...checkTestOnlyPublicExports({ root, ruleControls: rules, alias: config.tooling.alias, graph: { entries, edges } }));
  record(context, "TEST-002", "test-only-public-export", [...paths], "Internal entrypoints and their resolved repository consumers.");
}

function testPlans({ workspace, input: { config }, system }: OwnerContext): Plan[] {
  const owner = `${"units" in workspace ? "application" : "package"}:${workspace.id}`;
  const declared = system?.owners.find((entry) => entry.owner === owner);
  const suites = system?.suites.filter((suite) => suite.owner === owner) ?? [];
  const plans: Plan[] = [];
  if ("units" in workspace && workspace.profile.id === "react-client") {
    const authored = config.applications?.[workspace.id];
    const inherited = config.tooling.testing as { client?: unknown } | undefined;
    const selection = authored && Object.hasOwn(authored, "testing") ? authored.testing : workspace.testing ?? inherited?.client;
    if (selection) {
      const plan = resolveClientTesting({ source: workspace.paths.source, features: workspace.paths.units, tests: workspace.paths.tests }, selection);
      plans.push({ ...plan, manifest: path.posix.join(workspace.root, plan.manifest),
        configFile: path.posix.join(workspace.root, plan.configFile), checkLayout: declared?.testRoot !== plan.root });
    }
  }
  if (!("units" in workspace)) {
    const testing = config.tooling.testing as { packages?: readonly { path: string }[] | null } | undefined;
    for (const entry of testing?.packages ?? []) {
      if (entry.path !== workspace.root) continue;
      const plan = resolvePackageTesting({ packages: config.tooling.paths?.packages }, entry);
      plans.push({ ...plan, checkLayout: declared?.testRoot !== plan.root });
    }
  }
  const server = "units" in workspace && workspace.testing?.runner === "node-test" ? workspace : null;
  const files = server?.testing && "files" in server.testing ? server.testing.files
    .filter((pattern) => !/[*?{}[\]]/.test(pattern)).map((file) => path.posix.join(server.root, file)) : [];
  const required = new Set([...files, ...suites.flatMap(({ config }) => config ? [config] : [])]);
  for (const plan of plans) {
    if (plan.configFile) required.delete(plan.configFile);
    if (plan.setupFile) required.delete(plan.setupFile);
  }
  const source = server?.paths.source ?? declared?.sourceRoots[0] ?? workspace.root;
  const root = server?.paths.tests ?? declared?.testRoot ?? workspace.root;
  const defaults = { root, source, supportRoot: `${root}/support`, setupFile: null, configFile: null,
    checkLayout: false, checkMirror: false, dependencies: {} };
  const manifest = config.model.workspaces[workspace.workspaceId]?.manifest ?? path.posix.join(workspace.root, "package.json");
  if (required.size || server && !declared) {
    plans.push({ ...defaults, requiredFiles: [...required], manifest, checkLayout: Boolean(server && !declared) });
  }
  for (const cwd of new Set(suites.filter((suite) => suite.runner === "vitest").map((suite) => suite.cwd))) {
    const runnerManifest = path.posix.join(cwd, "package.json");
    const coverage = suites.some((suite) => suite.cwd === cwd && suite.runner === "vitest" && suite.coverage.mode !== "none");
    const catalog = clientTestingCatalog.devDependencies;
    const dependencies = { vitest: catalog.vitest, ...(coverage ? { "@vitest/coverage-v8": catalog["@vitest/coverage-v8"] } : {}) };
    const plan = plans.find((item) => item.manifest === runnerManifest);
    if (plan) plan.dependencies = { ...plan.dependencies, ...dependencies };
    else plans.push({ ...defaults, manifest: runnerManifest, dependencies });
  }
  return plans;
}

function checkPlans(context: OwnerContext) {
  const { input: { root, config }, output, workspace, rules } = context;
  const plans = testPlans(context);
  if (!plans.length) return;
  const paths = new Map<string, Set<string>>();
  const ignores = config.tooling.ignores ?? [];
  for (const plan of plans) {
    const layout: string[] = [];
    const tooling: string[] = [];
    let pairObserved = false;
    const found = checkClientTesting({ root, rules, ignores }, { internal: true, plan, kind: workspace.id,
      onInstalledPair: () => { pairObserved = true; },
      onEvidence: (name, detail) => (name === "layout" ? layout : tooling).push(...detail.paths) });
    output.diagnostics.push(...found);
    for (const { ruleId } of clientStageExecutors["client-testing"]) {
      let observed: string[];
      if (ruleId === "TEST-007") {
        const files = [plan.configFile, plan.setupFile, ...plan.requiredFiles ?? []].filter((file): file is string => !!file);
        if (!files.length) continue;
        observed = files.filter((file) => tooling.includes(file) && !isIgnoredPath(file, ignores));
      } else if (ruleId.startsWith("DEPS-")) {
        if (!plan.dependencies.vitest || ruleId === "DEPS-014" && !plan.dependencies["@vitest/coverage-v8"]) continue;
        if (isRuleExcepted(rules, ruleId, plan.manifest)) observed = [plan.manifest];
        else if (isIgnoredPath(plan.manifest, ignores) || ruleId === "DEPS-014" && !pairObserved) observed = [];
        else observed = tooling.filter((file) => file === plan.manifest || file.includes("node_modules/"));
      } else if (ruleId === "STRUCTURE-003") observed = [...layout, ...tooling];
      else if (plan.checkLayout === false || ruleId === "TEST-008" && plan.checkMirror === false) continue;
      else observed = layout;
      if (!paths.has(ruleId)) paths.set(ruleId, new Set());
      for (const file of observed) paths.get(ruleId)!.add(file);
    }
  }
  for (const { ruleId, rule } of clientStageExecutors["client-testing"]) {
    record(context, ruleId, rule, [...paths.get(ruleId) ?? []], `Test plan for ${workspace.id}.`,
      paths.has(ruleId) ? "unknown" : "not-applicable");
  }
}

export function checkWorkspaceTests(input: ProviderContext): ProviderOutput {
  const output: ProviderOutput = { diagnostics: [], errors: [], execution: [] };
  const { model } = input.config;
  const declaration = input.config.testingSystem ?? model.testingSystem;
  const system = declaration ? resolveTestingSystem(model, declaration) : undefined;
  for (const workspace of [...model.applications, ...model.packages]) {
    if (!input.analysisScope.full && !input.analysisScope.selectedWorkspaceIds.includes(workspace.workspaceId)) continue;
    const rules = { ...input.config.tooling.rules, ...("rules" in workspace ? workspace.rules : {}) };
    const context = { input, workspace, rules, system, output };
    for (const check of [checkPublicExports, checkPlans]) {
      try { check(context); }
      catch (error) {
        output.errors.push({ stage: check === checkPlans ? "client-testing" : "test-public-api",
          workspaceId: workspace.workspaceId, owner: workspace.owner, message: error instanceof Error ? error.message : String(error) });
      }
    }
  }
  return output;
}
