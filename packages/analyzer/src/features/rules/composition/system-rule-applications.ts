import { systemRuleApplicationSources } from "#src/features/architecture/contracts.js";
import type { RepositoryModel, RepositoryOwner, RepositoryScope } from "#src/features/architecture/index.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import type { RuleRegistry } from "#src/features/rules/domain/registry/model.types.js";
import { composeRuleApplications, readApplicationControls } from "#src/features/rules/domain/rule-applications.js";
import type { ApplicationSource, RuleApplication } from "#src/features/rules/domain/rule-applications.types.js";
import { normalizeRuleControls } from "#src/features/rules/domain/rule-controls.js";

/** One control-aware system application model is shared by Node execution and browser inspection. */
export function composeSystemRuleApplications(model: RepositoryModel): (RuleApplication & {
  repositoryOwner: RepositoryOwner | RepositoryScope;
  repositoryScope: RepositoryScope;
})[] {
  if (!model?.system) return [];
  const registry: RuleRegistry = lintMessageRegistry;
  const definitions = Object.values(registry).flatMap(category => Object.values(category));
  const groups = new Map<string, { kind: "application" | "package"; id: string; sources: ApplicationSource[] }>();
  for (const source of systemRuleApplicationSources(model)) {
    const repositoryOwner: { kind: "application" | "package"; id: string } = source.scope === "feature"
      ? { kind: "application", id: source.owner }
      : { kind: "package", id: source.target.owner };
    const key = JSON.stringify(repositoryOwner);
    const group = groups.get(key) ?? { ...repositoryOwner, sources: new Array<ApplicationSource>() };
    group.sources.push(source);
    groups.set(key, group);
  }
  return [...groups.values()].flatMap(({ kind, id, sources }) => {
    const owner = kind === "application"
      ? model.applications.find((entry) => entry.id === id)
      : model.packages.find((entry) => entry.id === id);
    const localRules = kind === "application" && owner && "rules" in owner ? owner.rules : {};
    const rules = normalizeRuleControls({ ...readApplicationControls(model.tooling.rules), ...localRules });
    const repositoryScope: RepositoryScope = kind === "application" ? { kind, applicationId: id } : { kind, packageId: id };
    return composeRuleApplications({ definitions, sources, rules }).applications.map((application) => ({
      ...application,
      id: `system:${application.id}`,
      repositoryOwner: owner?.owner ?? { ...repositoryScope },
      repositoryScope,
    }));
  });
}
