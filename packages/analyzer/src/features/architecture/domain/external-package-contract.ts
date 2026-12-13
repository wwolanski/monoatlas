import type { ExplicitArchitectureIssue } from "#src/features/architecture/domain/model.types.js";
import type { ExternalPackageContract, RepositoryModelConfig } from "#src/features/architecture/domain/repository-model.types.js";

const object = (value: unknown): value is object => value !== null && typeof value === "object" && !Array.isArray(value);
const packageName = (specifier: unknown) => typeof specifier === "string"
  ? specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0]
  : null;

/** Semantic checks after the complete external declarations pass the model schema. */
export function validateExternalPackageContracts(config: Pick<RepositoryModelConfig, "packages" | "externalPackages">): ExplicitArchitectureIssue[] {
  if (!object(config.externalPackages)) return [];
  const issues: ExplicitArchitectureIssue[] = [];
  const names = new Set(Object.values(config.packages ?? {}).map((entry) => entry.name));
  const issue = (field: string, code: string, message: string) => issues.push({ field, code, message,
    hint: "Review the installed external package version and its exact public entry; these declarations do not assign workspace ownership." });
  for (const [name, declaration] of Object.entries(config.externalPackages)) {
    const field = `externalPackages.${name}`;
    if (names.has(name)) issue(field, "managed-package-conflict", "Declare managed package capabilities on their workspace owner, not as an external package.");
    for (const [subpath, entry] of Object.entries(declaration.entries)) {
      const entryField = `${field}.entries.${subpath}`;
      if (subpath !== "." && (!subpath.startsWith("./") || subpath.slice(2).split("/").some((part) => !part || part === "." || part === ".."))) {
        issue(entryField, "invalid-subpath", "Use an exact public subpath such as . or ./browser, without traversal, empty segments or wildcards.");
      }
      if (entry.kind === "runtime" && !entry.capabilities.some((host) => host === "browser" || host === "node")) {
        issue(`${entryField}.capabilities`, "runtime-host-required", "A runtime entry must declare browser or node; use the tooling kind for build-time code.");
      }
      if (entry.kind === "tooling" && !entry.capabilities.includes("tooling")) {
        issue(`${entryField}.capabilities`, "tooling-capability-required", "A tooling entry must explicitly declare the tooling capability.");
      }
    }
  }
  return issues;
}

/** Resolve only explicit, version-matched metadata for the selected installed entry. */
export function resolveExternalPackageContract(
  declarations: RepositoryModelConfig["externalPackages"],
  edge: { packageName?: string | null; specifier: string; installedVersion?: string | null; runtime?: string },
): { status: "unknown"; reason: string } | {
  status: "declared";
  name: string;
  subpath: string;
  entry: ExternalPackageContract["entries"][string];
  version: string;
  provenance: { kind: "consumer-declaration"; field: string; version: string };
} {
  const name = packageName(edge.packageName ?? edge.specifier);
  if (!object(declarations) || !name || !Object.hasOwn(declarations, name)) return {
    status: "unknown" as const, reason: `Capability metadata for external package "${name ?? edge.specifier}" is not declared. Add a reviewed externalPackages declaration for its installed version and exact public entry.`,
  };
  const declaration = declarations[name];
  if (!edge.installedVersion || declaration.version !== edge.installedVersion) return {
    status: "unknown" as const, reason: `External package "${name}" capability declaration is for ${declaration.version}, but the resolved installed version is ${edge.installedVersion ?? "unknown"}. Review externalPackages.${name}.version before using its capability evidence.`,
  };
  const subpath = edge.specifier === name ? "."
    : typeof edge.specifier === "string" && edge.specifier.startsWith(`${name}/`) ? `.${edge.specifier.slice(name.length)}` : null;
  if (!subpath || !Object.hasOwn(declaration.entries, subpath)) return {
    status: "unknown" as const, reason: `Capability metadata for external entry "${edge.specifier}" is not declared for installed package "${name}". Declare that exact public entry in externalPackages.${name}.entries.`,
  };
  const entry = declaration.entries[subpath];
  if (entry.kind === "types" && edge.runtime === "value") return {
    status: "unknown" as const, reason: `The external entry "${edge.specifier}" is declared types-only, but this import remains a runtime value dependency. Review its entry contract and compiler emit mode.`,
  };
  return { status: "declared" as const, name, subpath, entry, version: declaration.version,
    provenance: { kind: "consumer-declaration", field: `externalPackages.${name}.entries.${subpath}`, version: declaration.version } };
}
