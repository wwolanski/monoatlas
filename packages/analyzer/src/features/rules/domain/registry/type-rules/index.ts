import { withProjectionLimitation } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleDefinition, RuleInput } from "#src/features/rules/domain/registry/model.js";
import { exportedTypeOutsideTypeFile } from "#src/features/rules/domain/registry/type-rules/exported-type-outside-type-file.js";
import { genericTypesFileName } from "#src/features/rules/domain/registry/type-rules/generic-types-file-name.js";
import { missingTypeExport } from "#src/features/rules/domain/registry/type-rules/missing-type-export.js";
import { runtimeConstruct } from "#src/features/rules/domain/registry/type-rules/runtime-construct.js";
import { singleConsumerType } from "#src/features/rules/domain/registry/type-rules/single-consumer-type.js";
import { unnecessaryTypeExport } from "#src/features/rules/domain/registry/type-rules/unnecessary-type-export.js";

const typeScopeInputs = [
  {
    path: "paths.source",
    role: "scope",
    description: "Production source root containing type declarations.",
  },
  {
    path: "paths.packages",
    role: "scope",
    description: "Optional package root containing type declarations.",
  },
];

const typeLocalityInputs = [
  ...typeScopeInputs,
  {
    path: "paths.features",
    role: "public-api",
    description: "Feature roots whose index files define public contracts.",
  },
  {
    path: "paths.tsconfig",
    role: "analysis-project",
    description: "Primary TypeScript project used for typed analysis.",
  },
  {
    path: "typescript.projects",
    role: "analysis-projects",
    description: "Package TypeScript projects used when package type-locality is enabled.",
  },
  {
    path: "packages.<id>.architecture.extensions.type-locality",
    role: "package-toggle",
    description: "Enables or disables type-locality diagnostics in one package.",
  },
  {
    path: "typeLocality.ignoredPrefixes",
    role: "exclusion",
    description: "Prefixes omitted by repository-wide type-locality analysis.",
  },
];

const configured = (definition: RuleDefinition, inputs: readonly RuleInput[] = typeScopeInputs) => withConfigurationInputs(definition, inputs);

const typeMessages = {
  exportedTypeOutsideTypeFile: configured(exportedTypeOutsideTypeFile, typeLocalityInputs),
  unnecessaryTypeExport: configured(unnecessaryTypeExport, typeLocalityInputs),
  singleConsumerType: configured(singleConsumerType, [...typeLocalityInputs,
    { path: "applications.<id>.architecture.features.<feature>.extensions.ports-and-adapters", role: "port-recognition",
      description: "A React feature's explicit selection controls whether the common port recognizer classifies its application ports." },
    { path: "applications.<id>.architecture.modules.<module>.extensions.ports-and-adapters", role: "port-recognition",
      description: "A Node business module's explicit selection controls whether the common port recognizer classifies its application ports." },
  ]),
  runtimeConstruct: configured(runtimeConstruct),
  genericTypesFileName: configured(genericTypesFileName),
  missingTypeExport: configured(missingTypeExport),
};

export const typesMessages = Object.fromEntries(Object.entries(typeMessages).map(([name, definition]) => [name,
  withProjectionLimitation(definition,
    definition.code === "TYPE-004"
      ? "Type locality uses resolved consumers, exact sibling type companions, same-file named members of shared/public contracts, and recognized ports/signature types in active client or server ports boundaries. Architecture supplies ownership facts, not a spatial obligation enforced by this rule; it remains explicitly unmapped."
      : definition.code === "TYPE-001" || definition.code === "TYPE-003"
      ? "This checker classifies type contracts from consumers, exports, and configured TypeScript projects. These are analysis-scope inputs, not spatial architecture effects, so the rule remains explicitly unmapped."
      : "This checker validates type-file scope or syntax under configured source and package roots. It has no spatial architecture evaluator, so the rule remains explicitly unmapped.")]));
