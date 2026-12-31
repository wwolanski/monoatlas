import type { ArchitectureChoiceOrigin, ResolvedArchitectureChoice } from "#src/features/architecture/domain/architecture-defaults.types.js";
import type { ResolvedExtensionObligation } from "#src/features/architecture/domain/extension-obligations.types.js";
import type { ConfigurationSource } from "#src/features/configuration/sources.js";

export type ConfigurationChoiceQuery = {
  readonly owner: { readonly kind: "application" | "package"; readonly id: string };
  readonly unit?: { readonly kind: "feature" | "module"; readonly id: string };
};

type LocatedDeclaration = ConfigurationSource & { readonly logicalKeys: readonly string[] };
type LocatedOrigin = Omit<ArchitectureChoiceOrigin, "keys"> & LocatedDeclaration;
export interface ConfigurationChoiceDescription extends Omit<ResolvedArchitectureChoice, "source"> {
  readonly source: LocatedOrigin | null;
  readonly edit: LocatedDeclaration;
}
interface ConfigurationObligation extends Omit<ResolvedExtensionObligation, "source" | "parameters"> {
  readonly source: LocatedOrigin | null;
  readonly parameters: Readonly<Record<string, { readonly value: unknown; readonly source: LocatedOrigin | null }>>;
  readonly execution: { readonly status: "not-run" };
}
export interface ConfigurationResolution {
  readonly apiVersion: "monoatlas.configuration-resolution/v1";
  readonly catalogVersion: number;
  readonly architectureVersion: number | null;
  readonly owner: ConfigurationChoiceQuery["owner"];
  readonly unit: NonNullable<ConfigurationChoiceQuery["unit"]> | null;
  readonly profile: "react-client" | "node-server" | "package";
  readonly choices: readonly (ConfigurationChoiceDescription & { readonly module: string | null })[];
  readonly obligations: readonly ConfigurationObligation[];
  readonly template: { readonly unitKind: "feature" | "module"; readonly choices: ConfigurationResolution["choices"] } | null;
}
