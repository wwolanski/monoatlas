import type { RepositoryModel } from "#src/features/architecture/domain/repository-model.types.js";
import { resolveUiPolicyDeclarations } from "#src/features/architecture/domain/ui-policy-resolution.js";
import { composeRuleApplications, lintMessageRegistry } from "#src/features/rules/index.js";

/** Resolve and compose UI policies for all repository consumers. */
export function resolveUiPolicies(model: RepositoryModel): ReturnType<typeof resolveUiPoliciesImpl> {
  return resolveUiPoliciesImpl(model);
}

function resolveUiPoliciesImpl(model: RepositoryModel) {
  const { groups, catalog, audits, ownerScopes } = resolveUiPolicyDeclarations(model);
  const definitions = Object.values(lintMessageRegistry).flatMap((category) => Object.values(category));
  const applications = groups.flatMap((group) => {
    const { target } = group[0];
    return composeRuleApplications({ definitions, sources: group.map(({ source }) => source), rules: target.rules as Parameters<typeof composeRuleApplications>[0]["rules"] }).applications.map((application) => ({ ...application, id: JSON.stringify([target.id, application.target.paths, application.id]), repositoryOwner: target.owner, repositoryScope: target.scope }));
  });
  return { applications, catalog, audits, ownerScopes };
}
