import type {
  ExplicitArchitecture, PackageTestingOptions, RepositoryApplication, RepositoryModelConfig, ServerArchitectureConfig,
} from "@monoatlas/analyzer/architecture";

type Workspace = { id: string; workspaceId: string; root: string };
type Application = Workspace & { units: readonly string[] };
type FixturePackage = Workspace & { name: string; capabilities: readonly string[] };
type Mutable<T> = { -readonly [Key in keyof T]: Mutable<T[Key]> };
type FixtureApplication<A> = Omit<Mutable<RepositoryApplication>, "architecture"> & { architecture: A };
type Tooling = {
  paths: { source: string; features: string | null; packages: string | null; tests: string | null; tsconfig: string | null };
  alias: string;
  ignores: string[];
  typescript: { manifest: string[]; defaultProjectFiles: string[]; projects: string[]; lintProject: string | null };
  typeLocality: { ignoredPrefixes: string[] };
  testing: {
    packages: Mutable<PackageTestingOptions>[] | null;
    roots: { path: string; ownership: string }[];
    filePatterns: string[];
    externalPatterns: string[];
    supportPatterns: string[];
  };
  tools: {
    eslint: { enabled: boolean; maxOldSpaceSizeMb: number };
    typecheck: { enabled: boolean; projects: string[] };
    knip: { enabled: boolean; config: string; directory: string | null; project: string; analysis?: string; treatConfigHintsAsErrors?: boolean };
    output: { format: string };
  };
  rulePolicy: string;
  rules: Record<string, unknown>;
};

export type FixtureConfig<Client extends string, Server extends string> =
  Omit<Mutable<RepositoryModelConfig>, "applications" | "tooling"> & {
    applications: Record<Client, FixtureApplication<Mutable<ExplicitArchitecture>>> &
      Record<Server, FixtureApplication<Mutable<ServerArchitectureConfig>>> &
      Record<string, Mutable<RepositoryApplication>>;
    tooling: Mutable<RepositoryModelConfig["tooling"]> & Tooling;
  };

export function repositoryModelConfig<
  Client extends string = "storefront" | "admin",
  Server extends string = "api" | "worker",
>(options?: {
  apps?: readonly (Application & { id: Client })[];
  servers?: readonly (Application & { id: Server })[];
  packages?: readonly FixturePackage[];
  unmanaged?: readonly (Workspace & { reason: string })[];
  tooling?: Record<string, unknown>;
}): FixtureConfig<Client, Server>;
