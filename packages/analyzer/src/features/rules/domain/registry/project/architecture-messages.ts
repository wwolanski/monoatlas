import { withProjectionLimitation } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleDefinition, RuleInput } from "#src/features/rules/domain/registry/model.types.js";
import { libraryDependencyRules } from "#src/features/rules/domain/registry/project/library-dependencies.js";
import { reactPlatformRules } from "#src/features/rules/domain/registry/project/react-platform.js";
import { referenceStructureRules } from "#src/features/rules/domain/registry/project/reference-structure.js";
import { sourceDirectory } from "#src/features/rules/domain/registry/project/source-directory.js";
import { typeCheck } from "#src/features/rules/domain/registry/project/typecheck.js";

const typecheckInputs = [
  { path: "tools.typecheck.enabled", role: "provider-toggle", description: "Enables the TypeScript typecheck provider." },
  { path: "tools.typecheck.projects", role: "analysis-project", description: "Frontend and package TypeScript projects checked by this rule." },
  { path: "paths.tsconfig", role: "default-source", description: "Primary project used when no explicit typecheck project list is configured." },
];
const sourceDirectoryInputs = [
  { path: "paths.source", role: "default-source", description: "Default directory checked when options.directory is omitted." },
];
const libraryDependencyInputs = [
  { path: "architecture.features.<feature>.decisions.server-cache-library", role: "integration-toggle", description: "Activates the TanStack Query package requirement for a feature." },
  { path: "architecture.features.<feature>.decisions.state-engine", role: "integration-selection", description: "Selects the feature state engine and its required package set." },
  { path: "architecture.features.<feature>.decisions.ui-state-engine", role: "integration-selection", description: "Selects the UI state engine and its required package set." },
  { path: "architecture.decisions.global-state-engine", role: "integration-selection", description: "Selects the repository global state engine and its required package set." },
  { path: "architecture.features.<feature>.decisions.workflow-engine", role: "integration-selection", description: "Selects the workflow engine and its required package set for the owning feature." },
  { path: "package.json", role: "package-declarations", description: "Declares required runtime or selected test packages in the owning workspace manifest." },
  { path: "node_modules", role: "installed-package-resolution", description: "Resolves actual installed package versions from the owning workspace." },
  { path: "paths.source", role: "application-package", description: "Locates the package that owns the configured client source tree." },
  { path: "applications.client.testing", role: "client-test-plan", description: "Selects required client test tooling and its package versions." },
  { path: "testing.packages", role: "package-test-plans", description: "Selects package test tooling and its required package versions." },
];
const reactPlatformInputs = [
  { path: "paths.source", role: "application-source", description: "The package owning this source root must declare the supported React runtime." },
  { path: "package.json#dependencies.react", role: "runtime-dependency", description: "Declares the supported React version in the application package." },
  { path: "package.json#dependencies.react-dom", role: "runtime-dependency", description: "Declares the supported React DOM version in the application package." },
  { path: "node_modules", role: "installed-dependencies", description: "Resolves actual installed versions from the application package." },
];
const referenceInputs = [
  { path: "architecture", role: "architecture-profile", description: "Resolves required nodes, roles, boundaries, and feature identities." },
  { path: "paths.source", role: "source-root", description: "Repository-relative production source root used by the structural model." },
  { path: "paths.features", role: "feature-root", description: "Immediate child of the source root whose directories are feature modules." },
  { path: "paths.packages", role: "package-root", description: "Optional package tree scanned for symbolic links." },
  { path: "paths.tests", role: "test-root", description: "Optional test tree scanned for symbolic links." },
  { path: "testing", role: "test-classification", description: "Existing test patterns exclude test files from production placement checks." },
  { path: "ignores", role: "scan-scope", description: "Repository-relative ignore patterns skip matching structural paths." },
];

const attachInputs = (definitions: Record<string, RuleDefinition>, inputs: readonly RuleInput[]) => Object.fromEntries(Object.entries(definitions).map(([name, definition]) => [
  name, definition.configuration?.architecture?.status === "declared"
    ? withConfigurationInputs(definition, inputs)
    : withProjectionLimitation(withConfigurationInputs(definition, inputs), "This native repository check has no spatial policy projection; its declared inputs describe the checked scope."),
]));

export const projectArchitectureMessages = {
  ...attachInputs(referenceStructureRules, referenceInputs),
  typeCheck: withProjectionLimitation(withConfigurationInputs(typeCheck, typecheckInputs),
    "This entry validates complete configured TypeScript projects through the compiler. It is project validation rather than an atomic code requirement or a spatial architecture effect."),
  ...attachInputs(libraryDependencyRules, libraryDependencyInputs),
  ...attachInputs(reactPlatformRules, reactPlatformInputs),
};

export const sourceDirectoryMessage = withProjectionLimitation(withConfigurationInputs(
  sourceDirectory,
  sourceDirectoryInputs,
), "This rule checks the configured source directory or its rule-specific override. It does not resolve architecture roles or decisions and has no spatial projection.");
