import type { FastifyArchitectureConfig, ResolvedRepositoryApplication, ServerArchitectureConfig } from "#src/features/architecture/index.js";
import type { FastifyRouteObservation } from "#src/features/changes/domain/http-public-contract.types.js";

export type RouteKey = Pick<FastifyRouteObservation, "method" | "url">;

export type FastifyApp = ResolvedRepositoryApplication & { architecture: ServerArchitectureConfig & { fastify: FastifyArchitectureConfig & {
  openapiEvidence?: { limitations: (RouteKey & { reason: string })[]; fingerprint: string };
} } };
