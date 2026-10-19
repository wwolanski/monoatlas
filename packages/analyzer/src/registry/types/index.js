import { exportedTypeOutsideTypeFile } from "#src/registry/types/exported-type-outside-type-file.js";
import { genericTypesFileName } from "#src/registry/types/generic-types-file-name.js";
import { missingTypeExport } from "#src/registry/types/missing-type-export.js";
import { runtimeConstruct } from "#src/registry/types/runtime-construct.js";
import { singleConsumerType } from "#src/registry/types/single-consumer-type.js";
import { unnecessaryTypeExport } from "#src/registry/types/unnecessary-type-export.js";
import { withConfigurationInputs } from "#src/registry/define-message.js";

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

export const typesMessages = {
  exportedTypeOutsideTypeFile: configured(exportedTypeOutsideTypeFile, typeLocalityInputs),
  unnecessaryTypeExport: configured(unnecessaryTypeExport, typeLocalityInputs),
  singleConsumerType: configured(singleConsumerType, typeLocalityInputs),
  runtimeConstruct: configured(runtimeConstruct),
  genericTypesFileName: configured(genericTypesFileName),
  missingTypeExport: configured(missingTypeExport),
};
