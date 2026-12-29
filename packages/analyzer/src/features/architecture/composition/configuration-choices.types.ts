import type { ArchitectureChoiceOrigin, ResolvedArchitectureChoice } from "#src/features/architecture/domain/architecture-defaults.types.js";
import type { ConfigurationSource } from "#src/features/configuration/sources.js";

export type ConfigurationChoiceQuery = {
  readonly owner: { readonly kind: "application" | "package"; readonly id: string };
  readonly unit?: { readonly kind: "feature" | "module"; readonly id: string };
};

type LocatedDeclaration = ConfigurationSource & { readonly logicalKeys: readonly string[] };
export interface ConfigurationChoiceDescription extends Omit<ResolvedArchitectureChoice, "source"> {
  readonly source: (Omit<ArchitectureChoiceOrigin, "keys"> & LocatedDeclaration) | null;
  readonly edit: LocatedDeclaration;
}
export interface ConfigurationResolution {
  readonly apiVersion: "monoatlas.configuration-resolution/v1";
  readonly catalogVersion: number;
  readonly architectureVersion: number | null;
  readonly owner: ConfigurationChoiceQuery["owner"];
  readonly unit: NonNullable<ConfigurationChoiceQuery["unit"]> | null;
  readonly profile: "react-client" | "node-server" | "package";
  readonly choices: readonly (ConfigurationChoiceDescription & { readonly module: string | null })[];
  readonly template: { readonly unitKind: "feature" | "module"; readonly choices: ConfigurationResolution["choices"] } | null;
}
