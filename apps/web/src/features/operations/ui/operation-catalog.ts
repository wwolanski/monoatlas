import type { BrowserOperationCatalog } from "@repoatlas/cli/operations";

declare const __REPOATLAS_OPERATION_CATALOG__: BrowserOperationCatalog;

const browserOperationCatalog: BrowserOperationCatalog = __REPOATLAS_OPERATION_CATALOG__;

export { browserOperationCatalog };
