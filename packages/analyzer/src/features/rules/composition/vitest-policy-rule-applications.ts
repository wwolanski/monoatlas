import {
  matchesTestingSuiteFile, resolveTestingExecutionPolicyRuleIds, resolveVitestPolicy,
  testingExecutionPolicyRuleIds, vitestExecutionPolicyRuleIds, vitestPolicyRuleIds, vitestPolicyTestContextRuleIds,
} from "#src/features/architecture/index.js";
import type { TestingSystemModel } from "#src/features/architecture/index.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import type { RuleDefinition } from "#src/features/rules/domain/registry/model.types.js";
import { composeRuleApplications, readApplicationControls } from "#src/features/rules/domain/rule-applications.js";
import type { ApplicationSource, RuleApplication, RuleApplicationModel } from "#src/features/rules/domain/rule-applications.types.js";

const vitestPolicyRuleIdsWithNativeV2Binding = ["VITEST-016", "VITEST-019", ...vitestPolicyRuleIds] as const;
const vitestPolicyRuleIdSet = new Set<string>([
  ...vitestPolicyRuleIdsWithNativeV2Binding, ...testingExecutionPolicyRuleIds, ...vitestExecutionPolicyRuleIds,
]);
const testContextRuleIds = new Set<string>([...vitestPolicyTestContextRuleIds, ...testingExecutionPolicyRuleIds]);

interface Input {
  readonly system: TestingSystemModel;
  readonly rules?: Readonly<Record<string, unknown>>;
}

const emptyModel: RuleApplicationModel = { apiVersion: "monoatlas.rule-applications/v1", applications: [] };

/** Project declared Vitest policy rules to suite-owned applications for analysis and inspection. */
export function resolveVitestPolicyRuleApplications({ system, rules = {} }: Input): RuleApplicationModel {
  const policy = resolveVitestPolicy(system);
  const isV3 = system.apiVersion === "monoatlas.testing-system/v3";
  if (!policy && !isV3) return emptyModel;

  const owners = new Map(system.owners.filter(({ management }) => management === "managed").map((owner) => [owner.owner, owner]));
  const suites = system.suites.filter((suite) => owners.has(suite.owner) && (suite.runner === "vitest" || isV3 &&
    resolveTestingExecutionPolicyRuleIds(system, suite.id).some((ruleId) => ["TEST-053", "TEST-054", "TEST-055"].includes(ruleId))));
  const sources: ApplicationSource[] = suites.flatMap((suite) => {
    const owner = owners.get(suite.owner);
    if (!owner) return [];
    const context = {
      owner: owner.owner,
      sourceRoots: [...owner.sourceRoots],
      testRoot: owner.testRoot,
      suiteIds: [suite.id],
      requirementIds: [],
    };
    const variants = suite.variants.map(({ id }) => id);
    const projects = [...new Set(suite.variants.flatMap(({ project }) => project ? [project] : []))];
    const shards = [...new Set(suite.variants.flatMap(({ shards: selected }) => selected))];
    const target = {
      id: `vitest-policy:${suite.owner}:${suite.id}`,
      owner: suite.owner,
      module: suite.id,
      paths: [owner.testRoot],
      excludedPaths: [...suite.files.exclude],
      selector: {
        runner: [suite.runner],
        suite: [suite.id],
        "files.include": [...suite.files.include],
        "files.exclude": [...suite.files.exclude],
        variants,
        projects,
        shards,
      },
    };
    const suiteRuleIds = [
      ...(policy && suite.runner === "vitest" ? vitestPolicyRuleIdsWithNativeV2Binding : []),
      ...(isV3 ? resolveTestingExecutionPolicyRuleIds(system, suite.id) : []),
    ];
    return suiteRuleIds.map((ruleId): ApplicationSource => ({
      ruleId,
      scope: suite.owner === "repository" ? "repository" : "feature",
      owner: suite.owner === "repository" ? "repository" : suite.owner,
      target,
      ...(testContextRuleIds.has(ruleId) ? {
        parameters: ruleId === "TEST-044" && policy ? { ...context, nestedAnalysis: policy.nestedAnalysis } : context,
      } : {}),
      conditions: [],
      origins: [{ kind: "vitest-policy", apiVersion: system.apiVersion, owner: suite.owner, suiteId: suite.id }],
      applicability: "applicable",
      unresolvedInputs: [],
    }));
  });

  const requestedRuleIds = new Set(sources.map(({ ruleId }) => ruleId));
  const allDefinitions: RuleDefinition[] = Object.values(lintMessageRegistry).flatMap((category) => Object.values(category));
  const definitions = allDefinitions.filter(({ code }) => requestedRuleIds.has(code));
  if (definitions.length !== requestedRuleIds.size || [...requestedRuleIds].some((ruleId) => !vitestPolicyRuleIdSet.has(ruleId) &&
    !testingExecutionPolicyRuleIds.includes(ruleId as typeof testingExecutionPolicyRuleIds[number]) &&
    !vitestExecutionPolicyRuleIds.includes(ruleId as typeof vitestExecutionPolicyRuleIds[number]))) {
    throw new TypeError("Vitest policy rule registry is incomplete.");
  }

  return composeRuleApplications({ definitions, sources, rules: readApplicationControls(rules) });
}

/** Match one repository path against the exact suite selectors attached to a Vitest policy application. */
export function matchesVitestPolicyPath(application: RuleApplication, path: string): boolean {
  if (!vitestPolicyRuleIdSet.has(application.ruleId) || typeof path !== "string") return false;
  const selector = application.target.selector;
  const [testRoot] = application.target.paths;
  if (!testRoot || path !== testRoot && !path.startsWith(`${testRoot}/`)) return false;
  const include = selector?.["files.include"] ?? [];
  const exclude = selector?.["files.exclude"] ?? [];
  if (!matchesTestingSuiteFile({ files: { include, exclude } }, path)) return false;
  return application.ruleId !== "VITEST-037" || /\.(?:c|m)?tsx?$/.test(path);
}
