import type { RepositoryModel, RepositoryOwner, RepositoryScope } from "#src/features/architecture/domain/repository-model.types.js";
import { isSourceLintExecutor, sourceLintOwners } from "#src/features/architecture/domain/source-lint.js";
import { composeRuleApplications, lintMessageRegistry, type RuleApplication } from "#src/features/rules/index.js";

const definitions = Object.values(lintMessageRegistry).flatMap(category => Object.values(category))
  .filter(definition => definition.executors.some(isSourceLintExecutor));

/** Keep the application identity independent of switches, thresholds and observed files. */
export function sourceLintApplications(model: RepositoryModel, directories?: readonly string[]): Array<RuleApplication & {
  repositoryOwner: RepositoryOwner; repositoryScope: RepositoryScope; workspaceId: string;
}> {
  return sourceLintOwners(model, directories).flatMap(({ scoped, owner, scope, workspaceId, paths, excludedPaths, rules }) => {
    const controls = { ...model.tooling.rules as Record<string, unknown>, ...rules } as Parameters<typeof composeRuleApplications>[0]["rules"];
    const sources = definitions.filter(({ code }) => (scoped[code] ?? paths).length).map(({ code, configuration }) => {
      const control = controls?.[code];
      const properties = configuration.optionsSchema.properties ?? {};
      const defaults = Object.fromEntries(Object.entries(properties).map(([name, schema]) => [name, schema.default]));
      return { ruleId: code, scope: "repository" as const, owner: "repository", applicability: "applicable" as const,
        target: { id: "source-lint", module: "source-lint", owner: workspaceId, paths: scoped[code] ?? paths, excludedPaths },
        parameters: { ...defaults, ...(typeof control === "object" ? control.options : {}) },
        origins: [{ kind: "production-source", workspaceId }] };
    });
    const ownerId = scope.kind === "application" ? scope.applicationId : scope.kind === "package" ? scope.packageId : workspaceId;
    return composeRuleApplications({ definitions, sources, rules: controls }).applications.map(application =>
      ({ ...application, id: ownerId + ":" + application.id, repositoryOwner: owner, repositoryScope: scope, workspaceId }));
  });
}
