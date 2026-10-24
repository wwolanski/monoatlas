import { exhaustiveDeps } from "#src/domain/rules/registry/query/exhaustive-deps.js";
import { infiniteQueryPropertyOrder } from "#src/domain/rules/registry/query/infinite-query-property-order.js";
import { mutationPropertyOrder } from "#src/domain/rules/registry/query/mutation-property-order.js";
import { noRestDestructuring } from "#src/domain/rules/registry/query/no-rest-destructuring.js";
import { noUnstableDeps } from "#src/domain/rules/registry/query/no-unstable-deps.js";
import { noVoidQueryFn } from "#src/domain/rules/registry/query/no-void-query-fn.js";
import { stableQueryClient } from "#src/domain/rules/registry/query/stable-query-client.js";

export const queryMessages = {
  exhaustiveDeps,
  noRestDestructuring,
  stableQueryClient,
  noUnstableDeps,
  infiniteQueryPropertyOrder,
  noVoidQueryFn,
  mutationPropertyOrder,
};
