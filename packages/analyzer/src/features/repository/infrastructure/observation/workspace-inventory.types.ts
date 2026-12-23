import type { RepositoryModel, RepositoryOwner, RepositoryPackage } from "#src/features/architecture/index.js";
import type { RepositorySelection } from "#src/features/repository/domain/path-selection.types.js";
import type { Manifest } from "#src/features/repository/infrastructure/observation/package-inventory.types.js";

export interface Issue { field: string | null; code: string; message: string }

export interface WorkspaceNode {
  id: string;
  workspaceId: string;
  root: string;
  manifestPath: string | null;
  manifest: Manifest;
  managed: boolean;
  owner: RepositoryOwner | null;
  technical?: boolean;
  language?: string;
  profile?: RepositoryModel["applications"][number]["profile"] | null;
  sourceRoot?: string | null;
  capabilities?: RepositoryPackage["capabilities"];
  packagePolicy: RepositoryPackage["policy"] | null;
  observedRoles?: Readonly<Record<string, string>>;
  packageContract?: RepositoryPackage["contract"] | null;
  toolingEntries?: readonly string[];
}

type Host = "browser" | "node";

interface WorkspaceFile {
  path: string; workspaceId: string; owner: RepositoryOwner | null; role?: string | null;
  toolingConfig: boolean; testOnly: boolean; executesTypeScript?: boolean; host: Host; hosts?: Host[];
}

export interface TestFile {
  path: string; executable?: boolean; assignedSuites?: readonly string[];
  role: string; roleOrigin?: string; owner?: string | null;
}

export interface WorkspaceInventory {
  apiVersion: "monoatlas.workspace-inventory/v1";
  root: string;
  manager: { name: string; declaration: string | null; lockfiles: string[] };
  nodes: WorkspaceNode[];
  issues: Issue[];
  files: WorkspaceFile[];
  excluded: { path: string; reason: string; workspaceId: string | null; rule?: { path: string; line: number; pattern: string } }[];
  selection?: RepositorySelection["summary"];
  repositorySelection?: RepositorySelection;
  assetFiles?: string[];
  directories?: string[];
  testingFiles?: Map<string, TestFile>;
  testSyntaxCache?: object;
}
