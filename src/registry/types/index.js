import { exportedTypeOutsideTypeFile } from "#src/registry/types/exported-type-outside-type-file.js";
import { genericTypesFileName } from "#src/registry/types/generic-types-file-name.js";
import { missingTypeExport } from "#src/registry/types/missing-type-export.js";
import { runtimeConstruct } from "#src/registry/types/runtime-construct.js";
import { singleConsumerType } from "#src/registry/types/single-consumer-type.js";
import { unnecessaryTypeExport } from "#src/registry/types/unnecessary-type-export.js";
import { withConfigurationInputs } from "#src/registry/define-message.js";

const typeInputs = [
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
  {
    path: "paths.features",
    role: "public-api",
    description: "Feature roots whose index files define public contracts.",
  },
  {
    path: "paths.tsconfig",
    role: "analysis-project",
    description: "TypeScript project used for typed analysis.",
  },
  {
    path: "typeLocality.ignoredPrefixes",
    role: "exclusion",
    description: "Prefixes omitted by repository-wide type-locality analysis.",
  },
];

const configured = (definition) => withConfigurationInputs(definition, typeInputs);

export const typesMessages = {
  exportedTypeOutsideTypeFile: configured(exportedTypeOutsideTypeFile),
  unnecessaryTypeExport: configured(unnecessaryTypeExport),
  singleConsumerType: configured(singleConsumerType),
  runtimeConstruct: configured(runtimeConstruct),
  genericTypesFileName: configured(genericTypesFileName),
  missingTypeExport: configured(missingTypeExport),
};
