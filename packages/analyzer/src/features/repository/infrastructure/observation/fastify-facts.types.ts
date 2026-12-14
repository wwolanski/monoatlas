import type { RepositoryOwner } from "#src/features/architecture/index.js";

interface Entry { file: string; export: string }
export interface Unit { id: string; path: string; owner?: RepositoryOwner }
export interface Application {
  id: string; workspaceId?: string; root: string; roles?: object; owner?: RepositoryOwner;
  units?: readonly Unit[];
  architecture?: { fastify?: { entry?: Entry }; directories?: { units?: string; plugins?: string } };
}
export interface FastifyOptions {
  root?: string; files?: readonly string[]; application?: Application; settings?: { root?: string; alias?: string; resolverContext?: object };
  graph?: { edges?: readonly { host?: string | null; status?: string; sourceTarget?: string | null; path: string;
    specifier?: string | null; toWorkspaceId?: string | null }[] };
  entry?: Entry; includeInputs?: boolean; entryOnly?: boolean; bootstrap?: string;
}
interface Site { path: string; line: number; column: number; reachable: boolean }
export interface Route extends Site {
  method: string; url: string; synthetic?: boolean; handlerReturnsSwagger?: boolean;
  schema: Record<string, unknown>; owner: RepositoryOwner;
}
export interface Registration extends Site {
  target: string; implementationTarget?: string; prefix: string | null; scope: string; prefixKnown: boolean;
}
export interface Lifecycle extends Site { kind: "signal" | "listen"; signal?: string }
export interface PluginOptions extends Site {
  plugin: string; scope: string; conditionallyReachable?: boolean;
  options: unknown; optionsKnown: boolean; optionsUnknownFields: string[];
}
export interface CorsGuard extends Site { scope: string; origin: unknown; originKnown: boolean; statusCode: number }
export interface Logging extends Site { scope: string; logger: unknown; loggerKnown: boolean; loggerUnknownFields: string[] }
export interface Incomplete extends Site { reason: string; ruleIds: string[]; registrationScope?: string }
export interface Facts {
  routes: Route[]; registrations: Registration[]; lifecycle: Lifecycle[]; options: PluginOptions[];
  corsGuards: CorsGuard[]; logging: Logging[]; unknown: Incomplete[];
  errors: { path: string; line?: number; column?: number; message: string }[];
  entryObserved?: boolean; inputs?: { path: string; fingerprint: string | null }[];
}
