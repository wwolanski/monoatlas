import { contains, policyApplications } from "#src/features/analysis/composition/evidence-applications.js";
import { bindExecutor } from "#src/features/analysis/composition/evidence-bindings.js";
import type { PlanningInput } from "#src/features/analysis/composition/evidence-bindings.js";
import { executorKey, freezeEvidencePlan, identity, subjectKey } from "#src/features/analysis/domain/evidence-plan.js";
import type { EvidencePlan, Executor, Obligation, Workspace } from "#src/features/analysis/domain/evidence-plan.js";
import { packageFeatureRuleIds, packageFeatureRulePaths } from "#src/features/architecture/index.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";
import type { RuleApplication } from "#src/features/rules/index.js";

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

type Slice = Pick<Obligation, "kind" | "keys"> & { node?: Workspace };

function slices(application: RuleApplication, input: PlanningInput, owners: Workspace[], ownerId: string | null,
  files: Map<string, string[]>, nonProduction: ReadonlySet<string>, overrides: Set<string>): Slice[] {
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
  const targets = owners.filter(({ id }) => ownerId === null ? !overrides.has(id) : ownerId === id);
  return targets.map((node) => {
    const declared = files.get(node.id) ?? [];
    if (packageFeatureRuleIds.includes(application.ruleId)) {
      const pkg = input.config.model.packages.find(({ workspaceId }) => node.id === workspaceId);
      const keys = pkg ? packageFeatureRulePaths({ root: pkg.root, packagePolicy: pkg.policy }, application.ruleId,
        declared.filter(file => !nonProduction.has(file))) : [];
      return { node, kind: keys.length ? "paths" : "empty", keys };
    }
    if (!excludes.length && roots.some((root) => contains(root, node.root))) {
      return { node, kind: declared.length ? "paths" : "empty", keys: declared };
    }
    const paths = application.ruleId === "API-015" ? roots : declared.filter((file) =>
      roots.some((root) => contains(root, file)) && !excludes.some((root) => contains(root, file)));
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
    digests.set(keys, identity("subjects", keys));
  }
  const overrides = new Map<string, Set<string>>();
  for (const policy of applications) {
    const owner = ownerIds.get(policy.id);
    if (!owner) continue;
    const set = overrides.get(policy.ruleId) ?? new Set<string>();
    set.add(owner);
    overrides.set(policy.ruleId, set);
  }
  const fingerprint = config.model.fingerprint;
  const plan: EvidencePlan = { fingerprint, applications, owners, bindings: [], obligations: [] };
  for (const application of applications) {
    const { id: applicationId, ruleId } = application;
    const targets = slices(application, input, owners, ownerIds.get(applicationId) ?? null, files, nonProduction, overrides.get(ruleId) ?? new Set());
    for (const { kind, keys, node } of targets) {
      const workspaceId = node?.id ?? null;
      const owner = config.model.applications.find((app) => app.workspaceId === workspaceId);
      const override = owner && Object.hasOwn(owner.rules, ruleId) ? getRuleControl(owner.rules, ruleId) : null;
      const severity = override?.severity ?? application.controls.severity;
      if (severity !== "error" && severity !== "warning" && severity !== "info") throw new TypeError("Invalid severity");
      const controls: Obligation["controls"] = override ?
        { ...application.controls, ...override, severity } : application.controls;
      const obligationId = identity("obligation", fingerprint, applicationId, workspaceId, kind, digests.get(keys) ?? identity("subjects", keys));
      const selection = !controls.enabled ? "RULE_DISABLED" : application.applicability === "out-of-scope" ? "OUT_OF_SCOPE"
        : workspaceId && !scope.selectedWorkspaceIds.includes(workspaceId) ? "OWNER_OMITTED" : null;
      const obligation = { obligationId, applicationId, ruleId, workspaceId, kind, keys, selection, controls };
      plan.obligations.push(obligation);
      const bindings = (executors.get(ruleId) ?? []).map((executor) => bindExecutor(input, application, obligation, executor, node));
      if (bindings.length && bindings.every(({ selected }) => selected === false)) obligation.selection ??= "NOT_SELECTED";
      plan.bindings.push(...bindings);
    }
  }
  return freezeEvidencePlan(plan);
}
