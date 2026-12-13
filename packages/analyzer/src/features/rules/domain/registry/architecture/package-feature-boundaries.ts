import { withProjectionLimitation } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

function requirement(code: string, subject: "source-code" | "file-presence" | "directory-layout" | "dependency-edge",
  summary: string, reason: string, fix: string) {
  const edge = subject === "dependency-edge";
  return withProjectionLimitation(defineMessage({
    code, subject, summary, reason, fix,
    capability: `architecture.packages.features.${code.toLowerCase()}`,
    certainty: edge ? "static-approximation" : "deterministic",
    tags: ["workspace", "packages", "features"],
    details: [subject === "source-code"
      ? "Recognizes static named declarations and named export lists in TypeScript entry files. Symbol resolution and runtime values are outside this check."
      : edge
      ? "Checks resolved same-package source imports and re-exports, including type edges and recognized literal loads. Computed and unresolved targets cannot establish a violation."
      : "Checks inventory source paths and declared entry locations. Empty directories, non-source files and export contents are outside this check."],
    executors: [{ provider: "monoatlas", integration: "native", rule: "workspace-graph",
      file: "src/features/analysis/infrastructure/checks/workspace-graph.js" }],
  }), code === "API-020" ? "The declared entries of an application module or package feature require an explicit named API."
    : code === "BOUNDARY-073" ? "A package activates this check by requiring direct facade entries."
    : "The enabled feature-layered package layout activates this workspace requirement independently of application policies.", [
    ...(code === "API-020" ? [
      { path: "applications.<id>.architecture.decisions.named-exports", role: "requirement-activation", description: "Require named exports from client or server module entries when true." },
      { path: "applications.<id>.architecture.entries.public", role: "public-api", description: "Public business entry relative to each server module." },
      { path: "rules.BOUNDARY-007.options.entrypoints", role: "public-api", description: "Client entry paths relative to each feature." },
    ] : []),
    ...(code === "BOUNDARY-073" ? [
      { path: "packages.<id>.architecture.decisions.facade.directEntries", role: "requirement-activation", description: "Disallow re-exports from peer distribution facades." },
    ] : []),
    { path: "packages.<id>.architecture.extensions.package-policy", role: "requirement-activation", description: "Enables package policy checks." },
    ...(code === "BOUNDARY-073" ? [] : [
      { path: "packages.<id>.architecture.decisions.layout", role: "requirement-activation", description: "Select feature-layered to activate package feature boundaries." },
      { path: "packages.<id>.architecture.decisions.layers", role: "layout", description: "The shared {feature} parent locates feature directories." },
      { path: "packages.<id>.architecture.features", role: "ownership", description: "Each key declares one feature with a required index.ts entry." },
      { path: "packages.<id>.architecture.features.<name>.decisions.public-entries", role: "public-api", description: "Additional feature-relative public entries isolate runtime or layer dependencies." },
    ]),
    edge
      ? { path: "workspaceGraph.edges[]", role: "dependency-edge", description: "Resolved local imports and re-exports from production source files." }
      : { path: "workspaceGraph.featureFiles[]", role: "checker-facts", description: "Source inventory and observed named exports for declared module entries." },
    ...(["BOUNDARY-072", "BOUNDARY-073"].includes(code) ? [
      { path: "packages.<id>.architecture.decisions.source-entrypoints", role: "public-api", description: "Explicit package facades." },
      { path: "packages.<id>.architecture.decisions.contract.entries", role: "public-api", description: "Sources exposed through the package contract." },
    ] : []),
  ]);
}

export const packageFeatureMessages = {
  namedPackageFeatureExport: requirement("API-020", "source-code",
    "Every public feature entry must expose a named API.",
    "An empty, default-only or wildcard entry leaves its named contract unspecified.",
    "Declare a named export or explicitly re-export a named value or type from this feature."),
  ownedPackageFeatureExport: requirement("API-021", "dependency-edge",
    "A package feature entry must re-export only its own feature's source within the package.",
    "Forwarding another feature's API hides which feature owns the contract.",
    "Remove the forwarding re-export and import the name directly from the owning feature entry."),

  packageFeatureEntry: requirement("STRUCTURE-011", "file-presence",
    "Each package feature must provide its index.ts and any additional declared entries.",
    "Consumers need stable source locations for each advertised feature API.",
    "Create the missing entry with named exports from this feature, or remove an obsolete additional declaration."),
  packageFeatureRoot: requirement("STRUCTURE-012", "directory-layout",
    "Package feature sources must be public entries or reside inside declared layers.",
    "Loose implementation files bypass layer ownership.",
    "Move the file into its feature layer or declare it as an additional public entry for an isolated API."),
  declaredPackageFeature: requirement("STRUCTURE-013", "directory-layout",
    "Every package feature directory with source files must have a declaration.",
    "A feature needs an explicit owner and architecture decisions.",
    "Declare the feature in the package architecture or move the file to an existing feature."),
  packageFeatureImport: requirement("BOUNDARY-070", "dependency-edge",
    "Code outside a package feature must use its public entries.",
    "Deep imports couple other features and package facades to private implementation paths.",
    "Export the required name from the target feature index.ts or an appropriate declared entry and import it there."),
  ownPackageFeatureEntry: requirement("BOUNDARY-071", "dependency-edge",
    "A package feature must avoid importing its own public entries.",
    "Importing an entry from inside its owner can create cycles and load unrelated dependencies.",
    "Import the defining module directly within this feature."),
  packageFeatureFacade: requirement("BOUNDARY-072", "dependency-edge",
    "A package feature must avoid importing its package facade.",
    "Depending on the package export surface from inside a feature reverses ownership and risks cycles.",
    "Use the defining module in this feature or a declared entry of the owning feature."),
};

export const directPackageFacade = requirement("BOUNDARY-073", "dependency-edge",
  "A package distribution facade must not re-export a peer facade.",
  "Chaining distribution facades couples otherwise independent entry contracts and can load unrelated code.",
  "Export the symbol through its owning feature entry, or from the owning public module in a package without feature boundaries.");
