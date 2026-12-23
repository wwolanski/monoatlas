import { defineMessage } from "@monoatlas/analyzer/extension";

import { browserApps, collectArchitectureFindings, manifestFor, sourceRoots } from "./observe.js";

const analyzerLayout = ["packages/analyzer/src", ".monoatlas/rules/architecture/analyzer-layers.js", ".monoatlas/rules/architecture/feature-entries.js"];
const manifests = ["analyzer", "cli", ...browserApps, "workspace-routes"].map(manifestFor);
const imports = [...sourceRoots, ...manifests];
const browserClosure = ["packages/analyzer/package.json#exports", "node_modules"];
const webImports = browserApps.flatMap((name) => [`apps/${name}/src`, `the @${name} source alias`]);
const dependency = "dependency-edge";

// Each entry names one requirement, with its own control and execution record.
const requirements = {
  "analyzer-owner-dependencies": ["SELF-001", dependency,
    "Same-layer analyzer dependencies must follow the feature and adapter group matrix.",
    "Peer features and adapter groups implement separate responsibilities even when they share a layer.",
    "Put the shared contract in an owner both modules may depend on, or declare the dependency if it belongs in the architecture.",
    [...analyzerLayout, manifests[0]]],
  "analyzer-owner-placement": ["SELF-002", "responsibility-location",
    "Analyzer source must be placed under a declared feature and valid layer structure.",
    "The source inventory gives code and data an accountable feature owner.",
    "Use a declared entry, facade or owning layer. Keep ports and adapters in their declared directions.", analyzerLayout],
  "analyzer-export-target": ["SELF-003", "export-declaration",
    "All analyzer package export targets must be public facades.",
    "Package entrypoints define a deliberate public surface independent of private layout.",
    "Declare src/index for the package root or a facade under src/public and point the export at it.", [manifests[0]]],
  "exported-public-placement": ["SELF-004", "export-declaration",
    "Every analyzer public file and nested facade directory must be declared by an export.",
    "The public directory mirrors the package surface and gives its files a consumer.",
    "Declare the intended package export or move private code out of src/public.", [...analyzerLayout, manifests[0]]],
  "thin-facades": ["SELF-005", "export-declaration",
    "Analyzer package and feature facades may contain only direct named re-exports.",
    "Public entrypoints expose contracts while implementation stays with its owner.",
    "Move the implementation into its layer and re-export the result directly.", analyzerLayout],
  "internal-facade-imports": ["SELF-006", dependency,
    "Analyzer internals must import the owner directly instead of using a public facade.",
    "Importing through an outward-facing entrypoint obscures ownership and can create cycles.",
    "Import the defining module for your own feature or a declared entry for another feature.", imports],
  "facade-to-facade": ["SELF-007", dependency,
    "Analyzer facades cannot depend on another facade of the same level.",
    "Direct re-exports keep each public surface independent of other consumer-facing entrypoints.",
    "Select a feature entry from a package facade or a defining module from a feature entry.", imports],
  "analyzer-layer-directions": ["SELF-008", dependency,
    "Analyzer dependencies must follow the declared layer directions.",
    "Inner layers should remain independent of adapter implementation and composition.",
    "Place wiring in composition and pass the required operation to the inner layer.", imports],
  "inner-runtime-dependencies": ["SELF-009", dependency,
    "Keep runtime dependencies within their permitted analyzer layers.",
    "Core contracts and use cases need to run without filesystem and tool execution details. Only analysis orchestration needs XState.",
    "Inject Node and tool operations from infrastructure. Keep XState in analysis orchestration and composition, with graph helpers in tests.", imports],
  "repository-lint-dependencies": ["SELF-010", dependency,
    "Analyzer repository observation adapters must be independent of lint executors.",
    "The repository observer provides facts to the lint adapter and other consumers.",
    "Keep lint execution in a dedicated adapter and pass observed facts inward.", imports],
  "test-exports": ["SELF-011", "export-declaration",
    "Workspace package exports must not expose test files.",
    "Test code can depend on fixtures and runners that are outside the production package contract.",
    "Remove the test target from package.json exports.", manifests],
  "production-test-imports": ["SELF-012", dependency,
    "Production workspace source must not import repository test code.",
    "Workspace test support should remain outside the shipped dependency graph.",
    "Move reusable production behavior into its owning source module.", imports],
  "cross-workspace-imports": ["SELF-013", dependency,
    "Internal source addresses must stay within the importing workspace.",
    "Direct source paths can bypass package exports and their conditions.",
    "Use the target workspace's declared package export.", imports],
  "declared-package-exports": ["SELF-014", dependency,
    "Package specifiers in workspace source must name declared MonoAtlas package exports.",
    "A specifier can only consume a package surface its owner publishes.",
    "Use an existing export or declare the new public entrypoint.", imports],
  "analyzer-package-dependencies": ["SELF-015", dependency,
    "Analyzer source must not use a MonoAtlas package specifier.",
    "The analyzer is the shared dependency and should address its own modules through their owners.",
    "Use the analyzer owner's internal source alias and keep application dependencies outside the analyzer.", imports],
  "web-analyzer-exports": ["SELF-016", dependency,
    "Browser imports of MonoAtlas packages must use the analyzer data APIs, the workspace route contract, or the type declarations for CLI operations.",
    "The browser app needs the data APIs while provider execution belongs to the Node process.",
    "Use the architecture, registry, run-events or workspace route API at runtime. Import CLI operation types with import type and load catalog data at build time.", webImports],
  "canonical-source-imports": ["SELF-018", dependency,
    "Workspace source must address internal dependencies through its canonical alias.",
    "Canonical aliases identify the workspace owner and avoid location-dependent relative addressing.",
    "Use #src for analyzer, #cli for CLI, or @web for web.", imports],
  "local-source-resolution": ["SELF-019", dependency,
    "Workspace-local code imports must resolve to source files.",
    "Dependencies on missing targets cannot be verified or loaded.",
    "Correct the target path or create the required module under its owner.", imports],
  "declared-import-aliases": ["SELF-020", dependency,
    "Package import aliases in workspace source must be declared by the owning manifest.",
    "An undeclared alias has no package-local resolution contract.",
    "Use an existing source alias or add the appropriate declared mapping.", imports],
  "web-shared-dependencies": ["SELF-021", dependency,
    "Web shared code may depend locally only on shared code.",
    "Shared code is reusable across features and app composition.",
    "Move the dependency to its feature or route and pass required values into shared code.", webImports],
  "web-layer-directions": ["SELF-025", dependency,
    "Internal web feature dependencies must follow their layer directions.",
    "Pure logic and application contracts should stay independent of presentation and wiring.",
    "Place composition in app and pass dependencies into the relevant layer.", webImports],
  "browser-export-dependencies": ["SELF-026", dependency,
    "The analyzer architecture, registry, run-events and browser feature runtime closure must use only approved browser-safe dependencies.",
    "The full browser surface must stay usable even when the app does not tree-shake an export.",
    "Keep runtime adapters behind Node entrypoints and share only pure contracts with browser exports.", browserClosure],
  "browser-dependency-resolution": ["SELF-027", dependency,
    "Approved dependencies of the analyzer browser exports must have a readable browser-compatible entry and runtime closure.",
    "Each approved dependency needs to be traversable before its browser safety can be established.",
    "Install or repair the approved package and ensure every runtime target resolves.", browserClosure],
  "feature-root": ["SELF-028", "export-declaration",
    "Each analyzer feature needs a nonempty index with statically resolved named exports from that feature.",
    "Consumers need a usable contract even when no import currently targets the feature.",
    "Add index.ts and re-export the feature's own named definitions.", analyzerLayout],
  "feature-entry-imports": ["SELF-029", dependency,
    "Cross-feature and package facade imports must use a declared feature entry.",
    "Direct paths and opaque loads bypass the contract and its static ownership checks.",
    "Import named symbols through a declared feature entry. Use a literal target for review.", [...analyzerLayout, manifests[0]]],
  "own-feature-entry": ["SELF-030", dependency,
    "Analyzer implementations cannot import their own feature entry, including through erased type references.",
    "Importing an outward contract internally can introduce dependencies on unrelated modules and cycles.",
    "Import the defining module directly within the same feature.", [...analyzerLayout, manifests[0]]],
  "feature-entry-audience": ["SELF-031", dependency,
    "Use feature entries only from their declared consumers and environments.",
    "A restricted entry can expose runtime dependencies or adapters beyond their permitted callers.",
    "Select an entry allowed for this owner, layer, adapter group and host or inject a port.", [...analyzerLayout, manifests[0]]],
};

const codes = Object.values(requirements).map(([code]) => code);
if (new Set(codes).size !== codes.length) throw new Error("Duplicate SELF rule ID in architecture registry.");

const architectureObservation = Symbol("self-architecture");

export const architectureRegistry = Object.fromEntries(Object.entries(requirements).map(([
  name, [code, subject, summary, reason, fix, inputs],
]) => [name, defineMessage({
  code, subject, summary, reason, fix,
  capability: `repository.architecture.${name}`,
  certainty: "static-approximation",
  configuration: {
    architecture: { status: "unmapped", effects: [], reason: "This control comes from the repository's internal architecture." },
    inputs: inputs.map((path) => ({ path, role: "checker-facts", description: summary })),
  },
  executors: [{ provider: "monoatlas", integration: "repository-check", rule: name, file: ".monoatlas/rules/architecture/observe.js" }],
})]));

export const architectureChecks = Object.entries(architectureRegistry).map(([name, { code }]) => ({
  name,
  ruleId: code,
  run({ root, isExcepted, observations = new Map(), selection }) {
    if (!observations.has(architectureObservation)) {
      observations.set(architectureObservation, collectArchitectureFindings(root, selection));
    }
    const issues = observations.get(architectureObservation).get(name);
    if (!issues) return true;
    const details = new Set(issues.filter(({ file }) => !isExcepted(file)).map(({ file, message }) => `${file}: ${message}`));
    return details.size ? { ok: false, output: [...details].sort().join("\n") } : true;
  },
}));
