import type { BrowserOperationCatalog } from "@monoatlas/cli/operations";

declare const __MONOATLAS_OPERATION_CATALOG__: BrowserOperationCatalog;

const browserOperationCatalog: BrowserOperationCatalog = __MONOATLAS_OPERATION_CATALOG__;

export { browserOperationCatalog };
