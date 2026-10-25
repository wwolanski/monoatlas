import { defineMessage } from "#src/domain/rules/registry/define-message.js";

const boundary = (definition) => defineMessage({
  subject: "dependency-edge",
  capability: `architecture.boundaries.${definition.code.toLowerCase()}`,
  certainty: "deterministic",
  tags: ["architecture", "boundaries"],
  ...definition,
});

export const domainStateFramework = boundary({
  code: "BOUNDARY-014",
  summary: "Domain and pure shared code must not depend on state or workflow libraries.",
  reason: "State and workflow runtimes belong to application-facing modules; importing them into domain or pure shared code couples core logic to execution frameworks.",
  fix: "Keep domain and pure shared modules framework-independent. Pass required behavior through a small contract and use state or workflow libraries in the owning application or composition layer.",
  executors: [{ provider: "eslint-plugin-boundaries", integration: "eslint-plugin", rule: "boundaries/dependencies", file: "src/infrastructure/eslint/create-config.js" }],
});

export const domainApplicationStore = boundary({
  code: "BOUNDARY-015",
  summary: "Domain and pure shared code must not depend on an application store.",
  reason: "An application store owns application state and must not become a dependency of reusable domain or pure shared logic.",
  fix: "Pass the needed value or operation into the domain code through a framework-independent contract. Keep store access in application, UI, or composition code.",
  executors: [{ provider: "eslint-plugin-boundaries", integration: "eslint-plugin", rule: "boundaries/dependencies", file: "src/infrastructure/eslint/create-config.js" }],
});

export const featureAppComposition = boundary({
  code: "BOUNDARY-021",
  summary: "Feature modules must not depend on application composition.",
  reason: "Application composition owns repository-wide wiring. Feature modules need stable contracts that the application can assemble.",
  fix: "Move the wiring into the application and pass the required capability into the feature through its public contract.",
  executors: [{ provider: "eslint-plugin-boundaries", integration: "eslint-plugin", rule: "boundaries/dependencies", file: "src/infrastructure/eslint/create-config.js" }],
});

export const pureCodeSharedUi = boundary({
  code: "BOUNDARY-022",
  summary: "Domain, application and pure shared code must not depend on shared UI.",
  reason: "Shared UI is presentation code. Core and application logic must remain usable without importing presentation components.",
  fix: "Move shared behavior into a framework-independent module and let UI consume its public contract.",
  executors: [{ provider: "eslint-plugin-boundaries", integration: "eslint-plugin", rule: "boundaries/dependencies", file: "src/infrastructure/eslint/create-config.js" }],
});

export const uiTransport = boundary({
  code: "BOUNDARY-023",
  summary: "Domain, application, pure shared code and UI must not depend on shared transport.",
  reason: "Transport code performs infrastructure work. Keep network and transport operations behind application or infrastructure boundaries.",
  fix: "Move transport calls behind an application operation or infrastructure adapter, then pass the required data through a framework-independent contract.",
  executors: [{ provider: "eslint-plugin-boundaries", integration: "eslint-plugin", rule: "boundaries/dependencies", file: "src/infrastructure/eslint/create-config.js" }],
});

export const selectedIntegration = boundary({
  code: "BOUNDARY-024",
  summary: "Import an integration only when it is selected for the actual owner.",
  reason: "An integration package is available only to owners whose effective architecture selects it.",
  fix: "Select the integration for this owner or replace the import with the integration already selected in its architecture contract.",
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/library-integration-selected", messageIds: ["BOUNDARY-024"], file: "src/infrastructure/eslint/rules/architecture/library-boundaries.js" }],
});

export const integrationRole = boundary({
  code: "BOUNDARY-025",
  summary: "Import an active integration only from an allowed architecture role.",
  reason: "Each integration is restricted to the modules and roles that own its use and lifecycle.",
  fix: "Move the integration import into an allowed module or role and expose the needed capability through that owner's contract.",
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/library-integration-role", messageIds: ["BOUNDARY-025"], file: "src/infrastructure/eslint/rules/architecture/library-boundaries.js" }],
});
