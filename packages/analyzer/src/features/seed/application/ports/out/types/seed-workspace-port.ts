import type { SeedDesignOptions } from "#src/features/architecture/index.js";

/** Generated files that can be projected into a workspace seed. */
export interface Entry {
  readonly path: string;
  readonly kind: string;
  readonly content?: string;
}

export interface SeedProjection<Design> {
  readonly design: Design;
  readonly architecture: object;
  readonly entries: readonly Entry[];
  readonly fingerprint: string;
}

export type SeedWorkspaceOptions<Design> = SeedDesignOptions & {
  design?: Design;
  featureName?: string;
  dryRun?: boolean;
};

export interface SeedResult<Design, Project extends SeedProjection<Design>> {
  apiVersion: "monoatlas.seed/v2";
  dryRun: boolean;
  root: string;
  files: string[];
  directories: string[];
  unchanged: string[];
  architecture: Project["architecture"];
  design: Project["design"];
  entries: Project["entries"][number][];
  projection: Project["entries"];
  fingerprint: string;
}
