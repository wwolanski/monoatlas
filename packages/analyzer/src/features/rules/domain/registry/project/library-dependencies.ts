import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

const make = (code: string, summary: string, reason: string, fix: string) => defineMessage({
  code,
  family: "DEPS",
  subject: "package-manifest",
  summary,
  reason,
  fix,
  capability: "project.dependencies.required-packages",
  certainty: "deterministic",
  tags: ["dependencies", "libraries", "runtime", "tests"],
  executors: [
    { provider: "monoatlas", integration: "native", rule: "library-dependencies", file: "src/features/analysis/infrastructure/adapters/out/checks/library-dependencies.js" },
    { provider: "monoatlas", integration: "native", rule: "react-platform", file: "src/features/analysis/infrastructure/adapters/out/checks/react-platform.js" },
    { provider: "monoatlas", integration: "native", rule: "client-test-tooling", file: "src/features/analysis/infrastructure/adapters/out/checks/client-testing.js" },
  ],
});

export const libraryDependencyRules = {
  requiredDeclaration: make("DEPS-008",
    "Declare packages required by the active runtime, integration or testing plan in an allowed manifest field.",
    "An active runtime, integration or testing plan needs each listed package declared for its assigned role.",
    "Declare the named package in its owning manifest using the field required for that runtime, integration or testing role."),
  supportedInstalledVersion: make("DEPS-009",
    "Use a supported stable major for each required package.",
    "The installed package must use a stable major supported by its active runtime, integration or testing role.",
    "Install a stable release from the supported major for the named package."),
  supportedDeclarationRange: make("DEPS-010",
    "Restrict required package ranges to the supported major for their role.",
    "A manifest range that includes unsupported majors can install versions outside the active runtime, integration or testing contract.",
    "Set the named manifest range so every allowed version belongs to the supported major for that package's role."),
  installedWithinDeclaredRange: make("DEPS-011",
    "Keep each installed required package within its valid declared range.",
    "The installed package must satisfy a valid range declared for that package.",
    "Correct the manifest range or install the version it declares."),
  installedPackageResolvable: make("DEPS-012",
    "Resolve each required package to an installed package with a valid version.",
    "A declaration alone does not make a package available to the owning workspace.",
    "Install the package in the owning workspace and ensure its package manifest contains a valid version."),
};
