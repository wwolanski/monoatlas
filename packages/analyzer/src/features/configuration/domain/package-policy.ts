import {
  layerPathForValidation, packageFeatureIssue, packageFeaturesSchema, packageLayersOverlap,
  validateDeclarations,
} from "#src/features/architecture/index.js";
import { normalizePath } from "#src/features/configuration/domain/paths.js";

export const DEFAULT_PACKAGE_POLICY = Object.freeze({
  enabled: true,
  defaultLayout: "flat",
  typeLocality: false,
  packages: {},
});

type DefaultLayout = "auto" | "flat" | "layered";
type Layout = DefaultLayout | "feature-layered";
type PortsLayout = "flat" | "directional";
type FeaturePolicies = Record<string, { publicEntries?: string[]; portsAndAdapters: boolean; portsAndAdaptersLayout: PortsLayout | null }>;
type Layers = Record<"domain" | "application" | "infrastructure" | "ui" | "composition", string>;
interface PackagePolicyEntry {
  enabled: boolean;
  layout: Layout;
  enforcePublicImports: boolean;
  typeLocality: boolean;
  sourceEntrypoints: string[];
  allowedDependencies: string[] | null;
  layers: Partial<Layers>;
  portsAndAdapters?: boolean;
  portsAndAdaptersLayout?: PortsLayout | null;
  features?: FeaturePolicies;
}

export interface PackagePolicy {
  enabled: boolean;
  defaultLayout: DefaultLayout;
  typeLocality: boolean;
  packages: Record<string, PackagePolicyEntry>;
}

function layout(value: unknown): value is Layout {
  return value === "auto" || value === "flat" || value === "layered" || value === "feature-layered";
}

function validateFeatures(value: unknown, field: string): asserts value is FeaturePolicies {
  const issues: unknown = validateDeclarations(packageFeaturesSchema, value, field);
  if (!Array.isArray(issues)) throw new TypeError("Expected configuration diagnostics");
  const issue: unknown = issues[0];
  if (!issue) return;
  mapping(issue, field);
  if (typeof issue.field !== "string" || typeof issue.message !== "string") {
    throw new TypeError("Invalid configuration diagnostic");
  }
  throw new TypeError(`${issue.field}: ${issue.message}`);
}

function layerName(value: string): value is keyof Layers {
  return Object.hasOwn(DEFAULT_PACKAGE_LAYERS, value);
}
const DEFAULT_PACKAGE_LAYERS = Object.freeze({
  domain: "src/domain",
  application: "src/application",
  infrastructure: "src/infrastructure",
  ui: "src/ui",
  composition: "src/composition",
});

export function resolvePackageLayers(overrides: Partial<Layers> = {}): Layers {
  return { ...DEFAULT_PACKAGE_LAYERS, ...overrides };
}
const ENTRY_KEYS = new Set([
  "enabled",
  "layout",
  "layers",
  "sourceEntrypoints",
  "allowedDependencies",
  "enforcePublicImports",
  "typeLocality",
  "portsAndAdapters",
  "portsAndAdaptersLayout",
  "features",
]);

function mapping(value: unknown, field: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${field} must be a mapping`);
  }
}

function relativePath(value: unknown, field: string, layout?: Layout): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${field} must be a non-empty relative path`);
  }
  const source = value.trim().replaceAll("\\", "/");
  const normalized = normalizePath(source).replace(/^\.\//, "").replace(/\/+$/, "");
  const layerPath: unknown = layerPathForValidation(normalized, layout);
  if (
    source.startsWith("/") ||
    /^[A-Za-z]:\//.test(source) ||
    /(?:^|\/)\.\.(?:\/|$)/.test(source) ||
    typeof layerPath !== "string" ||
    /[?*\u005B\u005D{}]/.test(layerPath)
  ) {
    throw new TypeError(`${field} must be a repository-relative path without globs or parent segments`);
  }
  if (normalized === "." || normalized.startsWith("../")) {
    throw new TypeError(`${field} must name a directory or file`);
  }
  return normalized;
}

function strings(value: unknown, field: string, validate: (entry: unknown, field: string) => string): string[] {
  if (!Array.isArray(value)) throw new TypeError(`${field} must be an array`);
  const result = value.map((entry, index) => validate(entry, `${field}[${index}]`));
  if (new Set(result).size !== result.length) {
    throw new TypeError(`${field} must not contain duplicates`);
  }
  return result;
}

function dependencyName(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(value)) {
    throw new TypeError(`${field} must be a package name`);
  }
  return value;
}

/** Validate and normalize the optional policy for package workspaces. */
export function normalizePackagePolicy(value: unknown = {}, packagesRoot: string | null = null): PackagePolicy {
  mapping(value, "packagePolicy");
  for (const key of Object.keys(value)) {
    if (!["enabled", "defaultLayout", "typeLocality", "packages"].includes(key)) {
      throw new TypeError(`packagePolicy has unknown key "${key}"`);
    }
  }
  const enabled = value.enabled ?? true;
  const defaultLayout = value.defaultLayout ?? "flat";
  const typeLocality = value.typeLocality ?? false;
  if (typeof enabled !== "boolean") throw new TypeError("packagePolicy.enabled must be boolean");
  if (typeof typeLocality !== "boolean") throw new TypeError("packagePolicy.typeLocality must be boolean");
  if (!layout(defaultLayout) || defaultLayout === "feature-layered") {
    throw new TypeError("packagePolicy.defaultLayout must be auto, flat, or layered");
  }
  const configured = value.packages ?? {};
  mapping(configured, "packagePolicy.packages");
  if (packagesRoot === null && Object.keys(configured).length > 0) {
    throw new TypeError("packagePolicy.packages requires paths.packages to name a package directory");
  }
  const packages: Record<string, PackagePolicyEntry> = {};
  for (const [rawPath, entry] of Object.entries(configured)) {
    const packagePath = relativePath(rawPath, `packagePolicy.packages[${JSON.stringify(rawPath)}]`);
    if (packagesRoot && packagePath !== packagesRoot && !packagePath.startsWith(`${packagesRoot}/`)) {
      throw new TypeError(`packagePolicy.packages.${packagePath} must be inside paths.packages (${packagesRoot})`);
    }
    mapping(entry, `packagePolicy.packages.${packagePath}`);
    for (const key of Object.keys(entry)) {
      if (!ENTRY_KEYS.has(key)) {
        throw new TypeError(`packagePolicy.packages.${packagePath} has unknown key "${key}"`);
      }
    }
    const prefix = `packagePolicy.packages.${packagePath}`;
    const options = {
      enabled: entry.enabled ?? true,
      layout: entry.layout ?? defaultLayout,
      enforcePublicImports: entry.enforcePublicImports ?? true,
      typeLocality: entry.typeLocality ?? typeLocality,
      sourceEntrypoints: strings(entry.sourceEntrypoints ?? [], `${prefix}.sourceEntrypoints`, relativePath),
      allowedDependencies: entry.allowedDependencies === undefined || entry.allowedDependencies === null
        ? null
        : strings(entry.allowedDependencies, `${prefix}.allowedDependencies`, dependencyName),
      layers: {},
    };
    if (typeof options.enabled !== "boolean" || typeof options.enforcePublicImports !== "boolean" || typeof options.typeLocality !== "boolean") {
      throw new TypeError(`${prefix}.enabled, enforcePublicImports and typeLocality must be boolean`);
    }
    if (!layout(options.layout)) throw new TypeError(`${prefix}.layout must be auto, flat, layered, or feature-layered`);
    const item: PackagePolicyEntry = { ...options, enabled: options.enabled, layout: options.layout,
      enforcePublicImports: options.enforcePublicImports, typeLocality: options.typeLocality };
    if (entry.portsAndAdapters !== undefined && typeof entry.portsAndAdapters !== "boolean") {
      throw new TypeError(`${prefix}.portsAndAdapters must be boolean`);
    }
    if (entry.portsAndAdapters === true && (item.enabled !== true || item.layout !== "layered")) {
      throw new TypeError(`${prefix}.portsAndAdapters requires enabled package policy with layout layered`);
    }
    if (entry.portsAndAdapters === true && entry.portsAndAdaptersLayout !== "flat" && entry.portsAndAdaptersLayout !== "directional") {
      throw new TypeError(`${prefix}.portsAndAdaptersLayout must be flat or directional when portsAndAdapters is enabled`);
    }
    if (entry.portsAndAdapters !== true && entry.portsAndAdaptersLayout !== undefined && entry.portsAndAdaptersLayout !== null) {
      throw new TypeError(`${prefix}.portsAndAdaptersLayout must be null when portsAndAdapters is disabled`);
    }
    if (entry.portsAndAdapters !== undefined) item.portsAndAdapters = entry.portsAndAdapters;
    const portLayout = entry.portsAndAdaptersLayout;
    if (portLayout === "flat" || portLayout === "directional" || portLayout === null) item.portsAndAdaptersLayout = portLayout;
    if (entry.layers !== undefined) {
      mapping(entry.layers, `${prefix}.layers`);
      for (const [layer, layerPath] of Object.entries(entry.layers)) {
        if (!layerName(layer)) throw new TypeError(`${prefix}.layers has unknown layer "${layer}"`);
        item.layers[layer] = relativePath(layerPath, `${prefix}.layers.${layer}`, item.layout);
      }
    }
    if (entry.features !== undefined) {
      validateFeatures(entry.features, `${prefix}.features`);
      item.features = structuredClone(entry.features);
    }
    const layers = resolvePackageLayers(item.layers);
    const featureIssue = packageFeatureIssue({ ...item, layers });
    if (featureIssue) throw new TypeError(`${prefix}.features: ${featureIssue}`);
    const layerPaths = Object.values(layers);
    for (const [index, left] of layerPaths.entries()) {
      if (layerPaths.some((right, otherIndex) => otherIndex !== index &&
          packageLayersOverlap(left, right))) {
        throw new TypeError(`${prefix}.layers paths must not overlap`);
      }
    }
    packages[packagePath] = item;
  }
  return { enabled, defaultLayout, typeLocality, packages };
}
