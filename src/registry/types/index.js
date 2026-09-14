import { exportedTypeOutsideTypeFile } from "#src/registry/types/exported-type-outside-type-file.js";
import { genericTypesFileName } from "#src/registry/types/generic-types-file-name.js";
import { missingTypeExport } from "#src/registry/types/missing-type-export.js";
import { runtimeConstruct } from "#src/registry/types/runtime-construct.js";
import { singleConsumerType } from "#src/registry/types/single-consumer-type.js";
import { unnecessaryTypeExport } from "#src/registry/types/unnecessary-type-export.js";

export const typesMessages = {
  exportedTypeOutsideTypeFile,
  unnecessaryTypeExport,
  singleConsumerType,
  runtimeConstruct,
  genericTypesFileName,
  missingTypeExport,
};
