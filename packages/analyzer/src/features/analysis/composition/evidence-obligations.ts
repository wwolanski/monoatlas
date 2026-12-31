import { contains, policyApplications } from "#src/features/analysis/composition/evidence-applications.js";
import { bindExecutor } from "#src/features/analysis/composition/evidence-bindings.js";
import type { PlanningInput } from "#src/features/analysis/composition/evidence-bindings.types.js";
import { isTypeLocalitySource } from "#src/features/analysis/composition/workspace-type-locality.js";
import { executorKey, freezeEvidencePlan, subjectKey } from "#src/features/analysis/domain/evidence-plan.js";
import type { EvidencePlan, Executor, Obligation, Workspace } from "#src/features/analysis/domain/evidence-plan.types.js";
import { isProductionStyleAsset } from "#src/features/analysis/domain/ui-style-scope.js";
import { isTypeRuleFile } from "#src/features/analysis/infrastructure/eslint/rules/type-rules/type-file-utils.js";
import { fingerprintEvidenceTuple } from "#src/features/analysis/infrastructure/repository/analysis-measurement.js";
import { packageBoundaryRuleIds, packageFeatureRulePaths, resolvePackageRoles } from "#src/features/architecture/index.js";
import { matchesSourceLintFile } from "#src/features/architecture/inspection.js";
import { matchesVitestPolicyPath } from "#src/features/rules/applications.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { inspectedElement, lintMessageRegistry, type RuleApplication } from "#src/features/rules/index.js";

interface Definition { code: string; executors: Executor[] }
function isDefinition(value: unknown): value is Definition {
  if (!value || typeof value !== "object" || !("code" in value) || typeof value.code !== "string" ||
    !("executors" in value) || !Array.isArray(value.executors)) return false;
  return value.executors.every((item: unknown) => item && typeof item === "object" &&
    "provider" in item && typeof item.provider === "string" &&
    "integration" in item && typeof item.integration === "string" &&
    "rule" in item && typeof item.rule === "string");
}
const entries: unknown[] = Object.values(lintMessageRegistry).flatMap(Object.values);
const definitions = entries.filter(isDefinition);
if (entries.length !== definitions.length) throw new TypeError("Invalid rule definition in analysis registry");
const executors = new Map(definitions.map(({ code, executors }) => [code,
  [...new Map(executors.map((executor) => [executorKey(executor), executor])).values()]]));

const uiPolicyRule = /^(?:STYLE-0(?:0[789]|1[0-7])|BOUNDARY-07[45]|TYPESCRIPT-008)$/;
const uiNativeStyleRule = /^STYLE-0(?:0[78]|1[0-7])$/;

function fileMatchesElement(ruleId: string, file: string): boolean {
  const registrations = executors.get(ruleId) ?? [];
  if (!registrations.length) return true;
  return registrations.some((executor) => {
    const element = inspectedElement(ruleId, executor);
    return element === "importSpecifier" ? /\.(?:[cm]?[jt]s|[jt]sx)$/i.test(file)
      : isTypeRuleFile(element, executor.rule, file);
  });
}

type Slice = Pick<Obligation, "kind" | "keys"> & { node?: Workspace };

function slices(application: RuleApplication, input: PlanningInput, owners: Workspace[], ownerId: string | null,
  files: Map<string, string[]>, styleFiles: ReadonlyMap<string, string[]>, nonProduction: ReadonlySet<string>, overrides: Set<string>): Slice[] {
  if (application.kind === "project-validation") {
    const seen = new Map<string, Slice>();
    for (const project of input.projects) {
      const key = subjectKey(project.path);
      const node = owners.find(({ id }) => id === project.workspaceId);
      if (seen.has(key) && seen.get(key)?.node !== node) throw new TypeError("Conflicting project ownership");
      seen.set(key, { node, kind: "project", keys: [key] });
    }
    return seen.size ? [...seen.values()].sort((a, b) => a.keys[0].localeCompare(b.keys[0])) : [{ kind: "empty", keys: [] }];
  }
  const candidates = executors.get(application.ruleId) ?? [];
  if (ownerId === null && candidates.every(({ provider, rule }) => provider === "knip" ||
    ["codegraph-source-index", "configuration-anchors", "system-contract"].includes(rule))) {
    return [{ kind: "repository", keys: ["repository"] }];
  }
  const roots = application.target.paths.map(subjectKey);
  const excludes = (application.target.excludedPaths ?? []).map(subjectKey);
  const locality = candidates.some((executor) => executor.rule === "type-locality");
  const targets = owners.filter(({ id }) => ownerId === null ? !overrides.has(id) : ownerId === id);
  return targets.map((node) => {
    let declared = files.get(node.id) ?? [];
    if (candidates.some(({ rule }) => rule === "extension-realization" || rule === "port-realization")) {
      const observed = declared.filter((file) => !nonProduction.has(file) && !/\.d\.[cm]?ts$/.test(file) &&
        roots.some((root) => contains(root, file)) && fileMatchesElement(application.ruleId, file));
      return { node, kind: "paths", keys: [...new Set([...roots, ...observed])].sort() };
    }
    if (application.target.module === "source-lint") {
      declared = declared.filter(file => !nonProduction.has(file) && matchesSourceLintFile(application.ruleId, file));
    }
    if (uiNativeStyleRule.test(application.ruleId)) {
      declared = [...declared, ...(styleFiles.get(node.id) ?? [])];
    }
    if (uiPolicyRule.test(application.ruleId)) declared = declared.filter((file) => !nonProduction.has(file) && !/\.d\.[cm]?ts$/.test(file));
    if (application.target.selector?.["files.include"]) {
      const keys = declared.filter((file) => matchesVitestPolicyPath(application, file));
      return { node, kind: keys.length ? "paths" : "empty", keys };
    }
    const relevant = (file: string) => locality
      ? isTypeLocalitySource(file, input.config.tooling.typeLocality?.ignoredPrefixes) &&
        (node.owner?.kind !== "package" || !nonProduction.has(file))
      : fileMatchesElement(application.ruleId, file);
    if (node.owner?.kind === "package" && packageBoundaryRuleIds.includes(application.ruleId)) {
      const pkg = input.config.model.packages.find(({ workspaceId }) => node.id === workspaceId);
      const observedRoles = pkg?.policy.layout === "auto" ? resolvePackageRoles(pkg, input.inventory.directories) : undefined;
      const keys = pkg ? packageFeatureRulePaths({ root: pkg.root, packagePolicy: pkg.policy, packageContract: pkg.contract, observedRoles }, application.ruleId,
        declared.filter(file => !nonProduction.has(file))).filter((file) =>
        roots.some((root) => contains(root, file)) && !excludes.some((root) => contains(root, file)) && relevant(file)) : [];
      return { node, kind: keys.length ? "paths" : "empty", keys };
    }
    if (!excludes.length && roots.some((root) => contains(root, node.root))) {
      const keys = declared.filter(relevant);
      return { node, kind: keys.length ? "paths" : "empty", keys };
    }
    const paths = application.ruleId === "API-015" ? roots : declared.filter((file) =>
      roots.some((root) => contains(root, file)) && !excludes.some((root) => contains(root, file)) && relevant(file));
    return { node, kind: paths.length ? "paths" : "empty", keys: [...new Set(paths)].sort() };
  });
}

export function compileAnalysisEvidence(input: PlanningInput): EvidencePlan {
  const { config, inventory, scope } = input;
  const { applications, owners: ownerIds } = policyApplications(config, inventory);
  const owners = inventory.nodes.filter((node) => node.managed !== false).map(({ id, owner, root }) => ({ id, owner, root }));
  const files = new Map<string, string[]>(owners.map(({ id }) => [id, []]));
  if (files.size !== owners.length || new Set(input.work.map(({ workId }) => workId)).size !== input.work.length) {
    throw new TypeError("Duplicate workspace or work identity");
  }
  const nonProduction = new Set<string>();
  const ownerRoots = [...owners].sort((left, right) => right.root.length - left.root.length);
  const styleFiles = new Map<string, string[]>();
  const testRoots = config.model.applications.flatMap(({ paths }) => paths.tests ? [paths.tests] : []);
  for (const asset of input.inventory.assetFiles ?? []) {
    if (!isProductionStyleAsset(asset, testRoots)) continue;
    const owner = ownerRoots.find(({ root }) => contains(root, asset));
    if (!owner) continue;
    const paths = styleFiles.get(owner.id) ?? [];
    paths.push(subjectKey(asset));
    styleFiles.set(owner.id, paths);
  }
  for (const file of inventory.files) {
    const key = subjectKey(file.path);
    files.get(file.workspaceId)?.push(key);
    if (file.testOnly || file.toolingConfig) nonProduction.add(key);
  }
  // Registry fallbacks share a workspace slice. Sorting and hashing it per executor
  // would scale with the product of rule count and source size.
  const digests = new Map<readonly string[], string>();
  for (const [id, paths] of files) {
    const keys = [...new Set(paths)].sort();
    files.set(id, keys);
    digests.set(keys, fingerprintEvidenceTuple("subjects", keys));
  }
  const overrides = new Map<string, Set<string>>();
  for (const policy of applications) {
    const owner = ownerIds.get(policy.id);
    // A suite adds a native check without replacing the owner's existing JS or other runner bindings.
    if (!owner || policy.target.selector?.["files.include"]) continue;
    const set = overrides.get(policy.ruleId) ?? new Set<string>();
    set.add(owner);
    overrides.set(policy.ruleId, set);
  }
  const fingerprint = config.model.fingerprint;
  const plan: EvidencePlan = { fingerprint, applications, owners, bindings: [], obligations: [] };
  for (const application of applications) {
    const { id: applicationId, ruleId } = application;
    const targets = slices(application, input, owners, ownerIds.get(applicationId) ?? null, files, styleFiles, nonProduction, overrides.get(ruleId) ?? new Set());
    for (const { kind, keys, node } of targets) {
      const workspaceId = node?.id ?? null;
      const owner = config.model.applications.find((app) => app.workspaceId === workspaceId);
      const override = owner && Object.hasOwn(owner.rules, ruleId) ? getRuleControl(owner.rules, ruleId) : null;
      const severity = override?.severity ?? application.controls.severity;
      if (severity !== "error" && severity !== "warning" && severity !== "info") throw new TypeError("Invalid severity");
      const controls: Obligation["controls"] = override ?
        { ...application.controls, ...override, severity } : application.controls;
      const selector = application.target.selector;
      const obligationId = fingerprintEvidenceTuple("obligation", fingerprint, applicationId, workspaceId, kind,
        selector ?? null, digests.get(keys) ?? fingerprintEvidenceTuple("subjects", keys));
      const selection = !controls.enabled ? "RULE_DISABLED" : application.applicability === "out-of-scope" ? "OUT_OF_SCOPE"
        : workspaceId && !scope.selectedWorkspaceIds.includes(workspaceId) ? "OWNER_OMITTED" : null;
      const obligation = { obligationId, applicationId, ruleId, workspaceId, kind, keys, selector, selection, controls };
      plan.obligations.push(obligation);
      const bindings = (executors.get(ruleId) ?? []).filter((executor) => {
        if (ruleId !== "VITEST-016" && ruleId !== "VITEST-019") return true;
        return (executor.provider === "oxlint") === Boolean(selector?.["files.include"]);
      }).map((executor) => bindExecutor(input, application, obligation, executor, node));
      if (bindings.length && bindings.every(({ selected }) => selected === false)) obligation.selection ??= "NOT_SELECTED";
      plan.bindings.push(...bindings);
    }
  }
  return freezeEvidencePlan(plan);
}
