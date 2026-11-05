import { exportedTypeOutsideTypeFile } from "#src/domain/rules/registry/types/exported-type-outside-type-file.js";
import { genericTypesFileName } from "#src/domain/rules/registry/types/generic-types-file-name.js";
import { missingTypeExport } from "#src/domain/rules/registry/types/missing-type-export.js";
import { runtimeConstruct } from "#src/domain/rules/registry/types/runtime-construct.js";
import { singleConsumerType } from "#src/domain/rules/registry/types/single-consumer-type.js";
import { unnecessaryTypeExport } from "#src/domain/rules/registry/types/unnecessary-type-export.js";
import { withConfigurationInputs } from "#src/domain/rules/registry/define-message.js";
import { withProjectionLimitation } from "#src/domain/rules/registry/architecture-metadata.js";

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
    path: "packagePolicy.typeLocality",
    role: "package-default",
    description: "Enables type-locality diagnostics in packages globally; defaults to false.",
  },
  {
    path: "packagePolicy.packages.<path>.typeLocality",
    role: "package-override",
    description: "Enables or disables type-locality diagnostics in one package.",
  },
  {
    path: "typeLocality.ignoredPrefixes",
    role: "exclusion",
    description: "Prefixes omitted by repository-wide type-locality analysis.",
  },
];

const configured = (definition, inputs = typeScopeInputs) => withConfigurationInputs(definition, inputs);

const typeMessages = {
  exportedTypeOutsideTypeFile: configured(exportedTypeOutsideTypeFile, typeLocalityInputs),
  unnecessaryTypeExport: configured(unnecessaryTypeExport, typeLocalityInputs),
  singleConsumerType: configured(singleConsumerType, [...typeLocalityInputs,
    { path: "applications.<id>.architecture.extensions.ports-and-adapters", role: "port-recognition",
      description: "Activates declared client port boundaries; recognized ports and signature types in that boundary keep application ownership regardless of direct consumer count." },
    { path: "applications.<id>.architecture.features.<feature>.extensions.ports-and-adapters", role: "port-recognition",
      description: "Feature-local selection determines whether its application ports are recognized." },
    { path: "applications.<id>.architecture.modules.<module>.portsAndAdapters", role: "port-recognition",
      description: "Server module selection determines whether its application ports are recognized, using the common port recognizer." },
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
