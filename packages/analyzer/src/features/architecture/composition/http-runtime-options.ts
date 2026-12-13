import { projectHttpRuntimeOptionsDefinition } from "#src/features/architecture/composition/owner-architecture-choices.js";
import { fastifyRuleApplications } from "#src/features/architecture/domain/fastify-contract.js";
import { getDisabledHttpRuntimeOptions, getHttpRuntimeOptionsDefinition } from "#src/features/architecture/domain/http-runtime-options.js";
import type { RuleArchitectureMetadata } from "#src/features/architecture/domain/model.types.js";
import { assertRuleContext, type lintMessageRegistry } from "#src/features/rules/index.js";

const { options } = getHttpRuntimeOptionsDefinition();
const { module, scope, options: authoredOptions } = projectHttpRuntimeOptionsDefinition();
const optionByRule = new Map(Object.values(authoredOptions).flatMap((definition) => definition.ruleIds.map((ruleId) => [ruleId, {
  id: definition.id, module, scope, path: definition.path, definition,
}] as const)));

export function getHttpRuntimeRuleOption(ruleId: string): NonNullable<RuleArchitectureMetadata["httpOption"]> | null {
  const option = optionByRule.get(ruleId);
  return option ? structuredClone(option) : null;
}

/** Ensure option metadata, executable applications and registered obligations agree. */
export function validateHttpRuntimeOptionRegistry(registry: Record<string, Record<string, (typeof lintMessageRegistry)["architecture"][string]>>): void {
  const definitions = new Map(Object.values(registry).flatMap((category) => Object.values(category)).map((definition) => [definition.code, definition]));
  const enabled = { ...getDisabledHttpRuntimeOptions(), ...Object.fromEntries(Object.entries(options).map(([id, { suggested }]) => [id, suggested])) };
  const rows = fastifyRuleApplications({
    id: "api", root: ".", paths: { source: "src" }, units: [],
    owner: { kind: "application", applicationId: "api", workspaceId: "api" },
    architecture: { fastify: { version: 1, entry: { file: "src/build-app.ts", export: "buildApp" }, options: enabled } },
  });
  for (const [ruleId, option] of optionByRule) {
    const definition = definitions.get(ruleId);
    if (!definition?.executors.length) throw new TypeError(`HTTP option ${option.id} references ${ruleId} without a registered executor.`);
    const application = rows.find((row: { ruleId: string }) => row.ruleId === ruleId);
    if (!application) throw new TypeError(`HTTP option ${option.id} does not activate ${ruleId} in the server contract.`);
    assertRuleContext(definition.parametersSchema, application.parameters, `${ruleId}.parameters`);
  }
}
