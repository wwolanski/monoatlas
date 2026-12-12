import type { FastifyArchitectureConfig, RepositoryOwner } from "#src/features/architecture/domain/repository-model.js";

export type FastifyRoutePolicy = FastifyArchitectureConfig["routes"][number];
export type FastifySchemaBinding = "bound" | "missing" | "unknown";
export type FastifyRouteStatus = "unchanged" | "new" | "changed" | "unobserved" | "unknown";

export interface FastifyRouteObservation {
  readonly file: string;
  readonly path: string;
  readonly line: number;
  readonly column: number;
  readonly method: string;
  readonly url: string;
  readonly kind: FastifyRoutePolicy["kind"] | null;
  readonly owner: RepositoryOwner;
  readonly reachable: boolean;
  readonly synthetic: boolean;
  readonly schema: {
    readonly body: FastifySchemaBinding;
    readonly params: FastifySchemaBinding;
    readonly query: FastifySchemaBinding;
    readonly response: {
      readonly state: FastifySchemaBinding;
      readonly responses: FastifyRoutePolicy["success"];
      readonly unsupported: readonly string[];
    };
  };
}

export interface FastifyRouteInspectionRow {
  readonly method: string;
  readonly url: string;
  readonly status: FastifyRouteStatus;
  readonly source: "manual" | "openapi" | null;
  readonly declaration: FastifyRoutePolicy | null;
  readonly observed: readonly FastifyRouteObservation[];
  readonly proposal: FastifyRoutePolicy | null;
  readonly weakens: boolean;
  readonly issues: readonly string[];
}

export interface FastifyRouteInspection {
  readonly apiVersion: "monoatlas.fastify-route-inspection/v1";
  readonly applicationId: string;
  readonly routes: readonly FastifyRouteInspectionRow[];
  readonly coveragePaths: readonly string[];
  readonly unknown: readonly { readonly path?: string; readonly line?: number; readonly reason: string }[];
  readonly errors: readonly { readonly path?: string; readonly field?: string; readonly message: string }[];
  readonly inputs: readonly { readonly path: string; readonly fingerprint: string }[];
  readonly fingerprint: string;
}

export function inspectFastifyRoutes(options: { readonly root?: string; readonly applicationId: string }): FastifyRouteInspection;
