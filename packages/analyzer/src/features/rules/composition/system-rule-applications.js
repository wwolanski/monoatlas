import { systemRuleApplicationSources } from "#src/features/architecture/domain/system-rule-applications.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { composeRuleApplications } from "#src/features/rules/domain/rule-applications.js";
import { normalizeRuleControls } from "#src/features/rules/domain/rule-controls.js";

/** One control-aware system application model is shared by Node execution and browser inspection. */
export function composeSystemRuleApplications(model) {
  if (!model?.system) return [];
  const definitions = Object.values(lintMessageRegistry).flatMap(Object.values);
  const groups = new Map();
  for (const source of systemRuleApplicationSources(model)) {
    const repositoryOwner = source.scope === "feature"
      ? { kind: "application", id: source.owner }
      : { kind: "package", id: source.target.owner };
    const key = JSON.stringify(repositoryOwner);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(source);
  }
  return [...groups].flatMap(([key, sources]) => {
    const { kind, id } = JSON.parse(key);
    const owner = kind === "application"
      ? model.applications.find((entry) => entry.id === id)
      : model.packages.find((entry) => entry.id === id);
    const rules = normalizeRuleControls({ ...model.tooling.rules, ...(kind === "application" ? owner?.rules ?? {} : {}) });
    return composeRuleApplications({ definitions, sources, rules }).applications.map((application) => ({
      ...application,
      id: `system:${application.id}`,
      repositoryOwner: owner?.owner ?? { kind, ...(kind === "application" ? { applicationId: id } : { packageId: id }) },
      repositoryScope: kind === "application" ? { kind: "application", applicationId: id } : { kind: "package", packageId: id },
    }));
  });
}
