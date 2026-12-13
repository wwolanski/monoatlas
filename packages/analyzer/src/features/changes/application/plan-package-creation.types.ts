import type { RepositoryPackage } from "#src/features/architecture/index.js";
import type { PlanRequest } from "#src/features/changes/domain/change-plan.types.js";

export interface PackageRequest extends PlanRequest {
  packageId: string; workspaceId: string; name: string; root: string; blueprint: "pure" | "contracts" | "browser" | "node" | "tooling";
  distribution: "source" | "publishable"; examples: boolean; consumers: string[]; policy?: RepositoryPackage["policy"];
}
