import { exhaustiveDeps } from "#src/registry/query/exhaustive-deps.js";
import { infiniteQueryPropertyOrder } from "#src/registry/query/infinite-query-property-order.js";
import { mutationPropertyOrder } from "#src/registry/query/mutation-property-order.js";
import { noRestDestructuring } from "#src/registry/query/no-rest-destructuring.js";
import { noUnstableDeps } from "#src/registry/query/no-unstable-deps.js";
import { noVoidQueryFn } from "#src/registry/query/no-void-query-fn.js";
import { stableQueryClient } from "#src/registry/query/stable-query-client.js";

export const queryMessages = {
  exhaustiveDeps,
  noRestDestructuring,
  stableQueryClient,
  noUnstableDeps,
  infiniteQueryPropertyOrder,
  noVoidQueryFn,
  mutationPropertyOrder,
};
