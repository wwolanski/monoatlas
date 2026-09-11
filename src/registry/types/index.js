import { exportedTypeOutsideTypeFile } from "./exported-type-outside-type-file.js";
import { genericTypesFileName } from "./generic-types-file-name.js";
import { missingTypeExport } from "./missing-type-export.js";
import { runtimeConstruct } from "./runtime-construct.js";
import { singleConsumerType } from "./single-consumer-type.js";
import { unnecessaryTypeExport } from "./unnecessary-type-export.js";

export const typesMessages = {
  exportedTypeOutsideTypeFile,
  unnecessaryTypeExport,
  singleConsumerType,
  runtimeConstruct,
  genericTypesFileName,
  missingTypeExport,
};
