import { defineMessage } from "@repoatlas/analyzer/extension";

import { collectArchitectureFindings } from "./observe.js";

const sourceRoots = ["packages/analyzer/src", "packages/cli/src", "packages/cli/bin", "apps/web/src"];
const analyzerLayout = ["packages/analyzer/src", ".repoatlas/rules/architecture/analyzer-layers.js"];
const manifests = ["packages/analyzer/package.json", "packages/cli/package.json", "apps/web/package.json", "packages/workspace-routes/package.json"];
const imports = [...sourceRoots, ...manifests];
const browserClosure = ["packages/analyzer/package.json#exports", "node_modules"];
const webImports = ["apps/web/src", "the @web source alias"];
const dependency = "dependency-edge";

// Each entry names one requirement, with its own control and execution record.
const requirements = {
  "analyzer-owner-dependencies": ["SELF-001", dependency,
    "Same-layer analyzer dependencies must follow the owner matrix.",
    "Peer owners implement separate responsibilities even when they share the same layer.",
    "Put the shared contract in an owner both modules may depend on, or declare the dependency if it belongs in the architecture.",
    [...analyzerLayout, manifests[0]]],
  "analyzer-owner-placement": ["SELF-002", "responsibility-location",
    "Analyzer source must be placed under a declared layer and owner.",
    "The source inventory gives code and data an accountable owner.",
    "Place the file or directory under its declared architectural owner.", analyzerLayout],
  "analyzer-export-target": ["SELF-003", "export-declaration",
    "All analyzer package export targets must be public facades.",
    "Package entrypoints define a deliberate public surface independent of private layout.",
    "Declare a facade under src/public and point the export at it.", [manifests[0]]],
  "exported-public-placement": ["SELF-004", "export-declaration",
    "Every analyzer public file and nested facade directory must be declared by an export.",
    "The public directory mirrors the package surface and gives its files a consumer.",
    "Declare the intended package export or move private code out of src/public.", [...analyzerLayout, manifests[0]]],
  "thin-facades": ["SELF-005", "export-declaration",
    "Analyzer executable public facades may contain only direct re-exports.",
    "Public entrypoints expose contracts while implementation stays with its owner.",
    "Move the implementation into its layer and re-export the result directly.", ["packages/analyzer/src/public"]],
  "internal-facade-imports": ["SELF-006", dependency,
    "Analyzer internals must import the owner directly instead of using a public facade.",
    "Importing through an outward-facing entrypoint obscures ownership and can create cycles.",
    "Import the owning layer or composition module directly.", imports],
  "facade-to-facade": ["SELF-007", dependency,
    "One analyzer public facade must not depend on another facade.",
    "Direct re-exports keep each public surface independent of other consumer-facing entrypoints.",
    "Re-export the underlying owner or composition module directly.", imports],
  "analyzer-layer-directions": ["SELF-008", dependency,
    "Analyzer dependencies must follow the declared layer directions.",
    "Inner layers should remain independent of adapter implementation and composition.",
    "Place wiring in composition and pass the required operation to the inner layer.", imports],
  "inner-runtime-dependencies": ["SELF-009", dependency,
    "Analyzer domain and application modules must be independent of Node and concrete tool executors.",
    "Core contracts and use cases need to run without filesystem and tool execution details.",
    "Put tool or Node execution in infrastructure and inject the required operation.", imports],
  "repository-lint-dependencies": ["SELF-010", dependency,
    "Analyzer repository observation must be independent of lint executors.",
    "The repository observer provides facts to the lint adapter and other consumers.",
    "Keep lint execution in the lint adapter and pass observed facts inward.", imports],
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
    "Package specifiers in workspace source must name declared RepoAtlas package exports.",
    "A specifier can only consume a package surface its owner publishes.",
    "Use an existing export or declare the new public entrypoint.", imports],
  "analyzer-package-dependencies": ["SELF-015", dependency,
    "Analyzer source must not use a RepoAtlas package specifier.",
    "The analyzer is the shared dependency and should address its own modules through their owners.",
    "Use the analyzer owner's internal source alias and keep application dependencies outside the analyzer.", imports],
  "web-analyzer-exports": ["SELF-016", dependency,
    "Browser imports of RepoAtlas packages must use the analyzer data APIs, the workspace route contract, or the type declarations for CLI operations.",
    "The browser app needs the data APIs while provider execution belongs to the Node process.",
    "Use the architecture, registry or workspace route API at runtime. Import CLI operation types with import type and load catalog data at build time.", webImports],
  "web-node-dependencies": ["SELF-017", dependency,
    "Web source must be independent of Node built-in modules.",
    "Node built-ins are unavailable in the browser runtime.",
    "Move the Node task to a Node-owned module and pass serializable data into the browser.", webImports],
  "canonical-source-imports": ["SELF-018", dependency,
    "Workspace source must address internal dependencies through its canonical alias.",
    "Canonical aliases identify the workspace owner and avoid location-dependent relative addressing.",
    "Use #src for analyzer, #cli for CLI, or @web for web-owned source.", imports],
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
  "web-feature-app-dependencies": ["SELF-022", dependency,
    "Web features must receive app composition through their contracts.",
    "An app-level dependency ties a feature to the routes that assemble it.",
    "Compose the dependency in app and pass data or a render slot into the feature.", webImports],
  "web-feature-entrypoints": ["SELF-023", dependency,
    "Web code outside features must enter each feature through its index.",
    "The index defines what route composition and shared consumers may use.",
    "Export the required feature contract through its index and update the import.", webImports],
  "web-self-entrypoints": ["SELF-024", dependency,
    "Web feature internals must import their own modules directly.",
    "Importing through the feature index can form cycles through outward-facing exports.",
    "Import the owning file through the feature's source alias.", webImports],
  "web-layer-directions": ["SELF-025", dependency,
    "Internal web feature dependencies must follow their layer directions.",
    "Pure logic and application contracts should stay independent of presentation and wiring.",
    "Place composition in app and pass dependencies into the relevant layer.", webImports],
  "browser-export-dependencies": ["SELF-026", dependency,
    "The analyzer architecture and registry runtime closure must use only approved browser-safe dependencies.",
    "The full browser surface must stay usable even when the app does not tree-shake an export.",
    "Keep runtime adapters behind Node entrypoints and share only pure contracts with browser exports.", browserClosure],
  "browser-dependency-resolution": ["SELF-027", dependency,
    "Approved dependencies of the analyzer browser exports must have a readable browser-compatible entry and runtime closure.",
    "Each approved dependency needs to be traversable before its browser safety can be established.",
    "Install or repair the approved package and ensure every runtime target resolves.", browserClosure],
  "runtime-cycles": ["SELF-028", dependency,
    "Workspace runtime source imports must be acyclic.",
    "Source cycles make initialization order fragile and obscure responsibility.",
    "Extract a shared lower-level contract or inject the dependency at composition time.", imports],
};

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
  executors: [{ provider: "repoatlas", integration: "repository-check", rule: name, file: ".repoatlas/rules/architecture/observe.js" }],
})]));

export const architectureChecks = Object.entries(architectureRegistry).map(([name, { code }]) => ({
  name,
  ruleId: code,
  run({ root, isExcepted, observations = new Map() }) {
    if (!observations.has(architectureObservation)) {
      observations.set(architectureObservation, collectArchitectureFindings(root));
    }
    const issues = observations.get(architectureObservation).get(name);
    if (!issues) return true;
    const details = new Set(issues.filter(({ file }) => !isExcepted(file)).map(({ file, message }) => `${file}: ${message}`));
    return details.size ? { ok: false, output: [...details].sort().join("\n") } : true;
  },
}));
