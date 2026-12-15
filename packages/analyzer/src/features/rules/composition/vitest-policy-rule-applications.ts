import {
  matchesTestingSuiteFile, resolveVitestPolicy, vitestPolicyRuleIds, vitestPolicyTestContextRuleIds,
} from "#src/features/architecture/index.js";
import type { TestingSystemModel } from "#src/features/architecture/index.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import type { RuleDefinition } from "#src/features/rules/domain/registry/model.types.js";
import { composeRuleApplications, readApplicationControls } from "#src/features/rules/domain/rule-applications.js";
import type { ApplicationSource, RuleApplication, RuleApplicationModel } from "#src/features/rules/domain/rule-applications.types.js";

const vitestPolicyRuleIdsWithNativeV2Binding = ["VITEST-016", "VITEST-019", ...vitestPolicyRuleIds] as const;
const vitestPolicyRuleIdSet = new Set<string>(vitestPolicyRuleIdsWithNativeV2Binding);
const testContextRuleIds = new Set<string>(vitestPolicyTestContextRuleIds);

interface Input {
  readonly system: TestingSystemModel;
  readonly rules?: Readonly<Record<string, unknown>>;
}

const emptyModel: RuleApplicationModel = { apiVersion: "monoatlas.rule-applications/v1", applications: [] };

/** Project v2 Vitest policy rules to suite-owned applications for analysis and inspection. */
export function resolveVitestPolicyRuleApplications({ system, rules = {} }: Input): RuleApplicationModel {
  const policy = resolveVitestPolicy(system);
  if (!policy) return emptyModel;

  const owners = new Map(system.owners.filter(({ management }) => management === "managed").map((owner) => [owner.owner, owner]));
  const suites = system.suites.filter((suite) => suite.runner === "vitest" && owners.has(suite.owner));
  const allDefinitions: RuleDefinition[] = Object.values(lintMessageRegistry).flatMap((category) => Object.values(category));
  const definitions = allDefinitions.filter(({ code }) => vitestPolicyRuleIdSet.has(code));
  if (definitions.length !== vitestPolicyRuleIdsWithNativeV2Binding.length) throw new TypeError("Vitest policy rule registry is incomplete.");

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
        runner: ["vitest"],
        suite: [suite.id],
        "files.include": [...suite.files.include],
        "files.exclude": [...suite.files.exclude],
        variants,
        projects,
        shards,
      },
    };
    return vitestPolicyRuleIdsWithNativeV2Binding.map((ruleId): ApplicationSource => ({
      ruleId,
      scope: suite.owner === "repository" ? "repository" : "feature",
      owner: suite.owner === "repository" ? "repository" : suite.owner,
      target,
      ...(testContextRuleIds.has(ruleId) ? {
        parameters: ruleId === "TEST-044" ? { ...context, nestedAnalysis: policy.nestedAnalysis } : context,
      } : {}),
      conditions: [],
      origins: [{ kind: "vitest-policy", apiVersion: system.apiVersion, owner: suite.owner, suiteId: suite.id }],
      applicability: "applicable",
      unresolvedInputs: [],
    }));
  });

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
