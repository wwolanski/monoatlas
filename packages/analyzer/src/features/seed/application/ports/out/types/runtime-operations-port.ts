import type {
  ArchitectureContentKind, RepositoryModelConfig, ServerArchitectureConfig,
  createServerArchitecture, projectServerSeedDesign, projectSystemSeedDesign,
} from "#src/features/architecture/index.js";

export type ServerDesign = ReturnType<typeof projectServerSeedDesign>;
type SystemDesign = ReturnType<typeof projectSystemSeedDesign>;

export interface ServerSeedOperations {
  createServerArchitecture: typeof createServerArchitecture;
  createServerRuntime(design: ServerDesign, architecture: ServerArchitectureConfig): {
    entries: readonly {
      kind: "file"; path: string; content: string; contentKind: ArchitectureContentKind;
      reason: { code: string; message: string };
    }[];
  };
}

export interface SystemSeedOperations {
  createServerArchitecture: typeof createServerArchitecture;
  createSystemRuntime(this: void, design: SystemDesign, architecture: ServerArchitectureConfig, client: SystemDesign["clientArchitecture"],
    options: Pick<ServerArchitectureConfig, "schedule" | "workers"> & { fastifyModules?: Record<string, string> }): {
    config: RepositoryModelConfig;
    entries: readonly { kind: string; path: string; content: string }[];
  };
}
