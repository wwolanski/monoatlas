import { systemRuleApplicationSources } from "#src/domain/architecture/system-rule-applications.js";
import { composeRuleApplications } from "#src/domain/rules/rule-applications.js";
import { normalizeRuleControls } from "#src/domain/rules/rule-controls.js";
import { lintMessageRegistry } from "#src/domain/rules/registry/message-registry.js";

const definitions = () => Object.values(lintMessageRegistry).flatMap(Object.values);

/** One control-aware system application model is shared by Node execution and browser inspection. */
export function composeSystemRuleApplications(model) {
  if (!model?.system) return [];
  const groups = new Map();
  for (const source of systemRuleApplicationSources(model)) {
    const key = source.scope === "feature" ? `application:${source.owner}` : `package:${source.target.owner}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(source);
  }
  return [...groups].flatMap(([key, sources]) => {
    const [kind, id] = key.split(":");
    const owner = kind === "application"
      ? model.applications.find((entry) => entry.id === id)
      : model.packages.find((entry) => entry.id === id);
    const rules = normalizeRuleControls({ ...model.tooling.rules, ...(kind === "application" ? owner?.rules ?? {} : {}) });
    return composeRuleApplications({ definitions: definitions(), sources, rules }).applications.map((application) => ({
      ...application,
      id: `system:${application.id}`,
      repositoryOwner: owner?.owner ?? { kind, ...(kind === "application" ? { applicationId: id } : { packageId: id }) },
      repositoryScope: kind === "application" ? { kind: "application", applicationId: id } : { kind: "package", packageId: id },
    }));
  });
}
