import { packageIntegrationInputs, withProjectionLimitation } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { exhaustiveDeps } from "#src/features/rules/domain/registry/query/exhaustive-deps.js";
import { infiniteQueryPropertyOrder } from "#src/features/rules/domain/registry/query/infinite-query-property-order.js";
import { mutationPropertyOrder } from "#src/features/rules/domain/registry/query/mutation-property-order.js";
import { noRestDestructuring } from "#src/features/rules/domain/registry/query/no-rest-destructuring.js";
import { noUnstableDeps } from "#src/features/rules/domain/registry/query/no-unstable-deps.js";
import { noVoidQueryFn } from "#src/features/rules/domain/registry/query/no-void-query-fn.js";
import { stableQueryClient } from "#src/features/rules/domain/registry/query/stable-query-client.js";

const queryInputs = [
  ...packageIntegrationInputs,
  { path: "architecture.features.<feature>.decisions.server-cache-library", role: "integration-selection", description: "Selects the supported server cache library for the owning feature; TanStack Query rules are available only when this integration is selected." },
  { path: "package.json#dependencies.@tanstack/react-query", role: "integration-package", description: "Declares the supported Query integration in the owning workspace package." },
  { path: "node_modules/@tanstack/react-query", role: "installed-integration", description: "Resolves the installed Query package recognized by the checker." },
];
const typedQueryInputs = [
  { path: "typescript.manifest", role: "scope", description: "Selects files where typed TanStack Query checks can run." },
  { path: "typescript.lintProject", role: "analysis-project", description: "Selects the TypeScript project that provides parser services for typed Query checks." },
  { path: "typescript.projects", role: "analysis-project", description: "Provides the configured project set from which the lint project is derived when no explicit lintProject is set." },
  { path: "paths.tsconfig", role: "analysis-project", description: "Provides the fallback TypeScript project when no TypeScript projects or lintProject override is configured." },
];
const projectionReason = "The rule analyzes recognized TanStack Query code patterns. Its result is not a spatial architecture constraint, and the shared projection does not evaluate Query call semantics; this rule remains explicitly unmapped.";

export const queryMessages = Object.fromEntries(Object.entries({
  exhaustiveDeps,
  noRestDestructuring,
  stableQueryClient,
  noUnstableDeps,
  infiniteQueryPropertyOrder,
  noVoidQueryFn,
  mutationPropertyOrder,
}).map(([name, definition]) => [name,
  withProjectionLimitation(definition, projectionReason,
    name === "noVoidQueryFn" ? [...queryInputs, ...typedQueryInputs] : queryInputs)]));
