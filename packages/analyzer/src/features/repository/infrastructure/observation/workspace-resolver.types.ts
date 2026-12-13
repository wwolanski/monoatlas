import type { RepositoryModel, RepositoryOwner, PackageTestingOptions } from "#src/features/architecture/index.js";
import type { ResolverContext } from "#src/features/repository/application/ports/in/types/module-resolution-settings-port.js";
import type { WorkspaceInventory } from "#src/features/repository/infrastructure/observation/workspace-inventory.types.js";

import type ts from "typescript";

export interface Project {
  path: string; workspaceId: string; owner?: { kind: string }; options: ts.CompilerOptions;
  fileNames: readonly string[]; references?: readonly string[];
}

export interface ResolverConfig {
  model: RepositoryModel;
  testingSystem?: RepositoryModel["testingSystem"];
  tooling: {
    alias: string;
    paths: Record<string, string | null>;
    testing?: {packages?: readonly PackageTestingOptions[] | null};
    reviewedDynamicLoads?: RepositoryModel["tooling"]["reviewedDynamicLoads"];
  };
}

export interface ResolverOptions {
  root: string;
  inventory: WorkspaceInventory;
  projects?: readonly Project[];
  resolverContext: ResolverContext;
  config?: ResolverConfig;
  observeFile?: (filename: string, exists: boolean) => void;
}

export interface Resolution {
  status: string; conditions: string[]; reason?: string | null;
  target?: string; sourceTarget?: string | null; toWorkspaceId?: string | null; toOwner?: RepositoryOwner | null;
  packageName?: string | null; via?: string; public?: boolean | null; candidates?: string[];
  sourceMode?: string; asset?: boolean; assetQuery?: string;
  installedManifest?: string; installedVersion?: string;
  declarationProvider?: { kind: string; packageName: string; dependencySection: string; installedManifest: string; installedVersion?: string };
}
