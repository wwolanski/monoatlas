import type { ArchitectureOrigin } from "#src/features/architecture/domain/model.types.js";
import type { RepositoryModel } from "#src/features/architecture/domain/repository-model.types.js";

export type Package = RepositoryModel["packages"][number];

export interface PortNode {
  nodeId: string; role: string; path: string; kind: "directory" | "file"; owner: string;
  provenance: ArchitectureOrigin[];
}

export interface PortEffect {
  ruleId: string; definitionId: string; paths: string[]; fact: "edge" | "adapter" | "file" | "binding" | "operation";
  activation: string; owner: string; applicability: "applicable";
}

export interface PackagePortReference {
  profile: "package"; version: 2; owner: string; repositoryOwner: Package["owner"];
  repositoryScope: { kind: "package"; packageId: string; feature?: string };
  nodes: PortNode[]; effects: PortEffect[];
}
