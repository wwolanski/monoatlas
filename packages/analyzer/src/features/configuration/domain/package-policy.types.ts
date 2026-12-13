import type { PortableArchitecture } from "#src/features/architecture/index.js";

type DefaultLayout = "auto" | "flat" | "layered";
export type Layout = DefaultLayout | "feature-layered";
type PortsLayout = "flat" | "directional";
export type FacadePolicy = { explicitExports: boolean; stableNames: boolean; directEntries: boolean } | null;
export type SharedLayers = { shared: string | null; ui: string | null; transport: string | null; composition: string | null } | null;
export type FeaturePolicies = Record<string, { publicEntries?: string[]; portsAndAdapters: boolean; portsAndAdaptersLayout: PortsLayout | null;
  portable?: PortableArchitecture | null }>;
export type Layers = Record<"domain" | "application" | "infrastructure" | "ui" | "composition", string>;
export interface PackagePolicyEntry {
  enabled: boolean;
  layout: Layout;
  enforcePublicImports: boolean;
  sourceEntrypoints: string[];
  allowedDependencies: string[] | null;
  layers: Partial<Layers>;
  portsAndAdapters?: boolean;
  portsAndAdaptersLayout?: PortsLayout | null;
  sourceLint?: boolean;
  facade?: FacadePolicy;
  portable?: PortableArchitecture | null;
  sharedLayers?: SharedLayers;
  features?: FeaturePolicies;
}

export interface PackagePolicy {
  enabled: boolean;
  defaultLayout: DefaultLayout;
  packages: Record<string, PackagePolicyEntry>;
}
