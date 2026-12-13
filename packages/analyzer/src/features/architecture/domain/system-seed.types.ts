import type { AuthoredClientArchitecture, AuthoredServerArchitecture } from "#src/features/architecture/domain/owner-architecture-config.types.js";

export interface SystemSeedDesign {
  readonly applications: {
    readonly api: { readonly architecture: AuthoredServerArchitecture };
    readonly client: { readonly architecture: AuthoredClientArchitecture };
  };
  readonly exposeHeadRoutes: boolean;
  readonly apiVersion: "monoatlas.system-seed-design/v3";
}
