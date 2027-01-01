import { extensionRuleApplications } from "#src/features/architecture/composition/extension-rule-applications.js";
import type { projectOwnerArchitectureChoices } from "#src/features/architecture/composition/owner-architecture-choices.js";
import { sourceLintApplications } from "#src/features/architecture/composition/source-lint-applications.js";
import { featurePublicEntryPaths } from "#src/features/architecture/domain/feature-public-entrypoints.js";
import { operationSource, operationTargets } from "#src/features/architecture/domain/operation-contracts/applications.js";
import { packageContractRuleIds } from "#src/features/architecture/domain/package-contract-graph.js";
import { packageFeatureRuleIds } from "#src/features/architecture/domain/package-feature-boundaries.js";
import { packageApiPaths, packagePrivacyRules } from "#src/features/architecture/domain/package-public-api.js";
import { packageSharedRoots, packageSharedRules } from "#src/features/architecture/domain/package-shared-boundaries.js";
import type { RepositoryModel, RepositoryRuleApplication, ResolvedRepositoryApplication } from "#src/features/architecture/domain/repository-model.types.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import type { RuleApplication } from "#src/features/rules/index.js";
import { composeRuleApplications, lintMessageRegistry } from "#src/features/rules/index.js";

type Source = Parameters<typeof composeRuleApplications>[0]["sources"][number];
type Rules = NonNullable<Parameters<typeof composeRuleApplications>[0]["rules"]>;
const definitions = () => Object.values(lintMessageRegistry).flatMap((category) => Object.values(category));

export const entryLintRules = ["API-002", "API-003", "API-004"];
export function moduleApplications(model: RepositoryModel, app: ResolvedRepositoryApplication, policy: readonly RuleApplication[] = []): (RepositoryRuleApplication & RuleApplication)[] {
  const rules = { ...model.tooling.rules as Rules, ...app.rules as Rules };
  const names = app.architecture?.profile === "module-layered" ? [app.architecture.entries.public] :
    getRuleControl(rules, "BOUNDARY-007").options.entrypoints as string[] | undefined;
  const sourceRoot = app.paths.source;
  const sourceApplications: Source[] = sourceRoot ? ["API-022", "API-023"].map((ruleId) => ({
    ruleId, scope: "feature", owner: app.id, applicability: "applicable",
    target: { id: `application:${app.id}:workspace-imports`, owner: app.id, paths: [sourceRoot] },
    origins: [{ kind: "application-source", applicationId: app.id }],
  })) : [];
  const sourceRules = composeRuleApplications({ definitions: definitions(), sources: sourceApplications, rules }).applications.map(application => ({
    ...application, id: `${app.id}:${application.id}`, repositoryOwner: app.owner,
    repositoryScope: { kind: "application" as const, applicationId: app.id },
  }));
  const moduleRules = app.units.flatMap(unit => {
    const paths = featurePublicEntryPaths(unit.path, names);
    const privacy = app.profile.id === "react-client" ? ["API-001"] : [];
    const applicationBypass = app.profile.id === "react-client" && app.architecture?.profile === "feature-layered" &&
      Boolean(app.architecture.layers.application && app.architecture.layers.composition && app.architecture.layers.infrastructure)
      ? ["API-025"] : [];
    const sources: Source[] = [...privacy, ...applicationBypass, ...entryLintRules, "API-005", "API-024", ...(app.namedExports ? ["API-020"] : [])].map(ruleId => ({
      ruleId, scope: "feature", owner: unit.id, applicability: "applicable",
      target: { id: `module:${app.id}:${unit.id}:exports`, owner: unit.id,
        ...(ruleId === "API-005" || ruleId === "API-024" ? { paths: [unit.path], excludedPaths: paths } : { paths }) },
      origins: [{ kind: "module-entries", applicationId: app.id, unitId: unit.id },
        ...policy.filter(item => item.ruleId === ruleId && item.owner === unit.id && item.applicability === "applicable")
          .flatMap(item => item.origins)],
    }));
    return composeRuleApplications({ definitions: definitions(), sources, rules }).applications.map(application => ({
      ...application, id: `${app.id}:${application.id}`, repositoryOwner: unit.owner,
      repositoryScope: { kind: "business-unit" as const, applicationId: app.id, unitId: unit.id },
    }));
  });
  return [...sourceRules, ...moduleRules];
}

export function packageApplications(model: RepositoryModel, pkg: RepositoryModel["packages"][number]): (RepositoryRuleApplication & RuleApplication)[] {
  const sources: Source[] = (pkg.policy.enabled ? packageContractRuleIds(pkg) : []).map((ruleId) => ({
    ruleId, scope: "repository", owner: "repository", applicability: "applicable",
    target: { id: `package:${pkg.id}:contract`, owner: pkg.name,
      paths: [ruleId === "API-015" ? model.workspaces[pkg.workspaceId].manifest! : pkg.root] },
    origins: [{ kind: "package-contract", packageId: pkg.id }],
  }));
  if (pkg.policy.enabled) {
    sources.push(...["API-022", "API-023"].map((ruleId) => ({
      ruleId, scope: "repository" as const, owner: "repository" as const, applicability: "applicable" as const,
      target: { id: `package:${pkg.id}:workspace-imports`, owner: pkg.name, paths: [pkg.root] },
      origins: [{ kind: "package-source", packageId: pkg.id }],
    })));
    const { entries, facades, privacyEntries } = packageApiPaths({ root: pkg.root, packagePolicy: pkg.policy, packageContract: pkg.contract });
    const featureLayout = pkg.policy.layout === "feature-layered";
    const moduleLayout = featureLayout || pkg.policy.layout === "layered" || pkg.policy.layout === "auto" && Boolean(pkg.observedRoles?.infrastructure);
    const add = (ruleId: string, paths: string[], excludedPaths?: string[]) => {
      if (!paths.length) return;
      sources.push({ ruleId, scope: "repository", owner: "repository", applicability: "applicable",
        target: { id: `package:${pkg.id}:features`, owner: pkg.name, paths, ...(excludedPaths ? { excludedPaths } : {}) },
        origins: [{ kind: "package-features", packageId: pkg.id }] });
    };
    for (const ruleId of [...(featureLayout ? packageFeatureRuleIds : []), ...packagePrivacyRules(pkg.policy, pkg.observedRoles)]) {
      if (ruleId === "API-001") add(ruleId, [...privacyEntries]);
      else if (["API-020", "API-021", "STRUCTURE-011", "API-025"].includes(ruleId)) add(ruleId, [...entries]);
      else if (ruleId === "BOUNDARY-073") add(ruleId, [...facades]);
      else add(ruleId, [pkg.root]);
    }
    for (const ruleId of packageSharedRules(pkg.policy, pkg.observedRoles)) add(ruleId, packageSharedRoots({ root: pkg.root, packagePolicy: pkg.policy, observedRoles: pkg.observedRoles }, ruleId));
    for (const ruleId of entryLintRules) {
      const facade = ruleId === "API-003" ? pkg.policy.facade?.explicitExports :
        ruleId === "API-004" ? pkg.policy.facade?.stableNames : undefined;
      const moduleEntries = featureLayout || moduleLayout && facade !== false;
      add(ruleId, [...new Set([...(moduleEntries ? entries : []), ...(facade ? facades : [])])]);
    }
    add("API-005", [pkg.root], [...new Set([...entries, ...facades])]);
    add("API-024", [pkg.root], [...new Set([...entries, ...facades])]);
  }
  return composeRuleApplications({ definitions: Object.values(lintMessageRegistry).flatMap((category) => Object.values(category)),
    sources, rules: model.tooling.rules as Rules }).applications.map((application) => ({ ...application,
    repositoryOwner: pkg.owner, repositoryScope: { kind: "package" as const, packageId: pkg.id } }));
}


export function repositoryWideApplications(model: RepositoryModel, choices: ReturnType<typeof projectOwnerArchitectureChoices>, targetPath?: string): {
  operationApplications: Array<ReturnType<typeof composeRuleApplications>["applications"][number] & {
    repositoryOwner: ReturnType<typeof operationTargets>[number]["owner"];
    repositoryScope: ReturnType<typeof operationTargets>[number]["location"]["scope"];
    entry: ReturnType<typeof operationTargets>[number]["entry"];
  }>;
  sourceApplications: Map<ReturnType<typeof sourceLintApplications>[number]["workspaceId"], ReturnType<typeof sourceLintApplications>>;
  realizationApplications: Map<ReturnType<typeof extensionRuleApplications>[number]["repositoryOwner"]["workspaceId"], ReturnType<typeof extensionRuleApplications>>;
} {
  const operationApplications = operationTargets(model, targetPath ? [targetPath] : [], !targetPath).map((target) => {
    const { entry, location, ruleId, controls } = target;
    const source = operationSource(target) as Source;
    const [application] = composeRuleApplications({
      definitions: definitions(), sources: [source], rules: { [ruleId]: getRuleControl(controls, ruleId) },
    }).applications;
    return { ...application, repositoryOwner: target.owner, repositoryScope: location.scope, entry };
  });
  const sourceApplications = Map.groupBy(sourceLintApplications(model), application => application.workspaceId);
  const realizationApplications = Map.groupBy(extensionRuleApplications(model, choices), application => application.repositoryOwner.workspaceId);
  return { operationApplications, sourceApplications, realizationApplications };
}
