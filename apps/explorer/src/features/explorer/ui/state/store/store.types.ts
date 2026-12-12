import type { RepositoryModelInspection, RepositoryModelReference, SeedProject } from "@monoatlas/analyzer/architecture";

export interface ExplorerState {
  overlay: "search" | "guide" | null;
  query: string;
}
export interface ExplorerRuntime {
  state: ExplorerState;
  repository: { reference: RepositoryModelReference; inspection: RepositoryModelInspection };
  project: Pick<SeedProject, "entries" | "references">;
  actions: {
    update: (patch: Partial<ExplorerState>) => void;
    inspect: (path: string) => void;
    configure: (id: string, owner: string) => void;
  };
}
