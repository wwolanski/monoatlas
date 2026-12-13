import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleConfigurationInput, RuleExecutor, RuleSchema } from "#src/features/rules/domain/registry/model.js";
import { decisionParameters, noParametersSchema, parameterSchemaVariants } from "#src/features/rules/domain/registry/parameter-schemas.js";

const make = (
  code: string, family: string, subject: string, summary: string, reason: string, fix: string,
  rule = "reference-structure", extraExecutors: readonly RuleExecutor[] = [],
  configuration: RuleConfigurationInput = {}, parametersSchema: RuleSchema = noParametersSchema,
) => defineMessage({
  code, family, subject, summary, reason, fix,
  parametersSchema,
  capability: family === "PLACEMENT" ? "repository.placement.assets" : "repository.structure.reference",
  certainty: "deterministic",
  tags: ["repository-structure", "architecture"],
  configuration,
  executors: [
    { provider: "monoatlas", integration: "native", rule, file: "src/features/analysis/infrastructure/adapters/out/checks/reference-structure.js" },
    ...extraExecutors,
  ],
});

export const referenceStructureRules = {
  realEntries: make("STRUCTURE-003", "STRUCTURE", "file-presence",
    "Inspected architecture and testing entries must be real repository entries, not symbolic links.",
    "MonoAtlas checks repository entries without following symbolic links, which can point outside the inspected workspace.",
    "Replace the symbolic link with a regular file or directory inside the repository.", "reference-structure", [
      { provider: "monoatlas", integration: "native", rule: "repository-symlink", file: "src/features/analysis/infrastructure/adapters/out/checks/client-testing.js" },
    ]),
  requiredNodeKind: make("STRUCTURE-004", "STRUCTURE", "directory-layout",
    "Required architecture paths must exist with their declared file or directory kind.",
    "The resolved architecture declares which repository paths are required and what kind of entry each path must contain.",
    "Create the required path with the declared kind, or correct the architecture configuration to match the intended responsibility.", "reference-structure", [], {
      architecture: {
        status: "declared",
        effects: ["ui-hook-structure", "ui-model-structure"],
        reason: "This rule checks required paths resolved from feature UI hook and model decisions.",
      },
    },
    parameterSchemaVariants(
      decisionParameters("placement"),
      decisionParameters("placement", "mappers", "formatters"),
    ),
  ),
  featureEntrypoint: make("STRUCTURE-005", "STRUCTURE", "file-presence",
    "Each concrete feature must have one configured public entrypoint.",
    "A public entrypoint gives other modules one supported way to access a feature.",
    "Create the configured entrypoint for the feature and export its intended public API there."),
  closedChildren: make("STRUCTURE-006", "STRUCTURE", "directory-layout",
    "Executable children of a closed architecture node must belong to declared responsibilities.",
    "Undeclared executable children have no resolved owner in a closed structural boundary.",
    "Move executable files into a declared child responsibility, or declare the intended child in the architecture."),
  representableFeatureName: make("STRUCTURE-007", "STRUCTURE", "directory-layout",
    "Feature directory names must be representable by the configured architecture profile.",
    "MonoAtlas uses feature directory names as stable identities in resolved architecture and diagnostics.",
    "Rename the directory to a clear single name beginning with a letter, then update references to that feature."),
  executableOutsideAssets: make("PLACEMENT-003", "PLACEMENT", "responsibility-location",
    "Executable application behavior must live outside the static assets tree.",
    "The assets tree owns static media and presentation resources, while executable behavior belongs to application or feature responsibilities.",
    "Move the executable file into the application or feature responsibility that owns its behavior."),
};
