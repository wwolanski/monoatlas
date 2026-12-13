import type { RuleConfiguration, RuleDefinition, RuleInspectionRule, RuleSchema } from "#src/features/rules/domain/registry/model.types.js";
import type { INSPECTION_API_VERSION } from "#src/features/rules/domain/registry/static-inspection.js";

export interface ControlSchema extends RuleSchema {
  readonly $schema: string;
  readonly title: string;
  readonly description: string;
  readonly oneOf: readonly [
    { readonly type: "boolean"; readonly description: string },
    {
      readonly type: "object";
      readonly additionalProperties: false;
      readonly required: readonly string[];
      readonly properties: Readonly<Record<"enabled" | "severity" | "exceptions" | "options", RuleSchema>>;
    },
  ];
}

export interface RuleInspection {
  readonly apiVersion: typeof INSPECTION_API_VERSION;
  readonly rule: RuleInspectionRule;
  readonly configuration: Omit<RuleConfiguration, "optionsSchema"> & {
    readonly path: string;
    readonly options: { readonly supported: boolean; readonly schema: RuleSchema };
    readonly defaults: { readonly enabled: true; readonly severity: RuleDefinition["defaultSeverity"]; readonly exceptions: readonly string[] };
    readonly schema: ControlSchema;
  };
}
