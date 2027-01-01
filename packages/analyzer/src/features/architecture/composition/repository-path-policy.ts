import { extensionRealizationRuleIds } from "#src/features/architecture/composition/extension-rule-applications.js";
import type { importRuleScopesForPath } from "#src/features/architecture/domain/import-model.js";
import type { ArchitectureNodeInspection, ControlCoverage } from "#src/features/architecture/domain/model.types.js";
import type { resolveRepositoryOwner } from "#src/features/architecture/domain/repository-model.js";
import type { RepositoryModelConfig, RepositoryModelInspection, RepositoryModelReference, RepositoryRuleApplication, ResolvedRepositoryApplication } from "#src/features/architecture/domain/repository-model.types.js";
import { matchesSourceLintFile } from "#src/features/architecture/domain/source-lint.js";
import { resolveTestingSystem } from "#src/features/architecture/domain/testing-system.js";
import { CONFIG_FILE_NAME, isConfigFragmentPath } from "#src/features/configuration/index.js";
import { getControlCoverage } from "#src/features/inspection/index.js";
import { matchesVitestPolicyPath, resolveVitestPolicyRuleApplications } from "#src/features/rules/applications.js";
import { getRuleControl, isRuleExcepted } from "#src/features/rules/controls.js";
import type { RuleApplication } from "#src/features/rules/index.js";
import { composeRuleApplications, lintMessageRegistry } from "#src/features/rules/index.js";

type Source = Parameters<typeof composeRuleApplications>[0]["sources"][number];
type Rules = NonNullable<Parameters<typeof composeRuleApplications>[0]["rules"]>;
type InspectedRule = RepositoryRuleApplication & RuleApplication & { origins: readonly { kind: string }[] };
const definitions = () => Object.values(lintMessageRegistry).flatMap((category) => Object.values(category));
function isRegistryOrigin(origin: unknown) { return typeof origin === "object" && origin !== null && "kind" in origin && origin.kind === "registry"; }

// These declarations concern a single configuration document or source root.
// They do not apply recursively to files beneath a matching directory.
export function inputApplications(reference: RepositoryModelReference, path: string, location: ReturnType<typeof resolveRepositoryOwner>, app?: ResolvedRepositoryApplication): (RepositoryRuleApplication & RuleApplication)[] {
  const sources: Source[] = [];
  const rules = { ...reference.tooling.rules as Rules, ...(app?.rules as Rules ?? {}) };
  const policies: RuleApplication[] = [];
  if (path === CONFIG_FILE_NAME || isConfigFragmentPath(path)) {
    const fragment = path !== CONFIG_FILE_NAME;
    const ids = reference.ownerConfigurationVersion === 4 ? ["TOOLING-013", "TOOLING-014", "TOOLING-015"] : ["TOOLING-013"];
    for (const ruleId of ids) sources.push({
      ruleId, scope: "repository", owner: "repository",
      applicability: fragment ? "unknown" : "applicable",
      target: { id: `configuration:${path}`, owner: "repository", paths: [path] },
      origins: [{ kind: "configuration-document", path }],
      unresolvedInputs: fragment ? [{ source: "configuration-document", status: "unknown",
        reason: "Only documents reached by a configuration include are analyzed. The model alone does not retain include locations." }] : [],
    });
  }
  if (reference.testingSystem) {
    const system = resolveTestingSystem(reference, reference.testingSystem);
    const { owners, suites } = system;
    if (owners.some(({ testRoot }) => path.startsWith(testRoot + "/"))) {
      policies.push(...resolveVitestPolicyRuleApplications({ system, rules }).applications
        .filter((application) => matchesVitestPolicyPath(application, path)));
    }
    for (const owner of owners) {
      if (owner.management !== "managed" || !owner.sourceRoots.includes(path) || !suites.some((suite: { owner: string }) => suite.owner === owner.owner)) continue;
      sources.push({ ruleId: "TEST-037", scope: "repository", owner: "repository", applicability: "applicable",
        target: { id: `testing:${owner.owner}:${path}`, owner: owner.owner, paths: [path] },
        origins: [{ kind: "testing-system", owner: owner.owner, path: "testingSystem.owners[].sourceRoots" }] });
    }
  }
  if (sources.length) policies.push(...composeRuleApplications({ definitions: definitions(), sources, rules }).applications);
  return policies.map((application) => ({
    ...application, repositoryOwner: location.owner ?? { kind: "repository" as const }, repositoryScope: location.scope,
  }));
}

/** Resolve design-time controls for a selected repository path without execution evidence. */
export function getRepositoryDesignCoverage(config: RepositoryModelConfig, inspection: RepositoryModelInspection, rules?: readonly string[], reviews?: ArchitectureNodeInspection["reviews"]): ControlCoverage {
  const { path, ruleApplications, applicationId, context } = inspection;
  // Registry fallbacks describe the catalog at repository scope. Only concrete
  // applications and checks declared by the boundary belong in its inspector.
  const projected = rules ?? [...(context?.rules ?? []), ...(inspection.policy?.controls ?? []).map(({ ruleId }) => ruleId),
    ...ruleApplications.filter((entry) => (entry as InspectedRule).origins.some((origin) => !isRegistryOrigin(origin))).map(({ ruleId }) => ruleId)];
  const ids = [...new Set([...projected, ...ruleApplications.filter(({ target }) => target.module === "system").map(({ ruleId }) => ruleId)])];
  const configured = { ...config.tooling.rules as Rules, ...(applicationId ? config.applications[applicationId]?.rules : {}) };
  const controls = Object.fromEntries(ids.map((id) => [id, getRuleControl(configured, id)]));
  return getControlCoverage({ path, rules: ids, reviews: reviews ?? context?.reviews ?? [], definitions: definitions(),
    controls, exceptedRules: ids.filter((id) => isRuleExcepted(controls, id, path)), ruleApplications: { applications: ruleApplications as readonly InspectedRule[] } });
}

export function resolvePathRuleApplications({ applications, hasPackage, hasApplication, unitId, path, sourceFile, relatedRules, importScopes }: {
  applications: readonly (RepositoryRuleApplication & RuleApplication)[]; hasPackage: boolean; hasApplication: boolean; unitId: string | null; path: string; sourceFile: boolean; relatedRules: readonly string[]; importScopes: ReturnType<typeof importRuleScopesForPath>;
}): (RepositoryRuleApplication & RuleApplication)[] {
  return applications.filter((application) =>
    (application.target.module !== "source-lint" || sourceFile && matchesSourceLintFile(application.ruleId, path)) &&
    (!hasPackage && ["API-001", "API-025"].includes(application.ruleId) && application.owner === unitId ||
      application.target.paths.some((target) => target === "." || path === target || path.startsWith(`${target}/`) ||
        extensionRealizationRuleIds.has(application.ruleId) && (path === "." || target.startsWith(`${path}/`)))) &&
    !application.target.excludedPaths?.some((target) => path === target || path.startsWith(`${target}/`)) &&
    // Registry fallbacks describe unresolved catalogue activation. They are
    // relevant here only when this boundary names the requirement; they must
    // not make unrelated paths appear to activate every architecture rule.
    (application.applicability !== "unknown" ||
      !application.origins.every((origin) => isRegistryOrigin(origin)) || relatedRules.includes(application.ruleId)))
    .map((application) => {
      if (hasApplication && ["API-001", "API-025"].includes(application.ruleId) && !application.target.paths.includes(path)) {
        return { ...application, applicability: "out-of-scope" as const };
      }
      const scope = importScopes?.get(application.ruleId);
      if (!scope || !application.origins.every((origin) => isRegistryOrigin(origin))) return application;
      return { ...application, applicability: scope.policies.length ? "applicable" as const : "out-of-scope" as const,
        unresolvedInputs: [], importSource: scope };
    });
}
