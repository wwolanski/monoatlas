import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleDefinitionInput } from "#src/features/rules/domain/registry/model.types.js";
import { closedParametersSchema } from "#src/features/rules/domain/registry/parameter-schemas.js";

type CoreBoundary = Pick<RuleDefinitionInput, "code" | "summary" | "reason" | "fix" | "subject" | "details"> & {
  activationValues: string[];
  effects: string[];
  executor: string;
};

const boundary = (definition: RuleDefinitionInput) => defineMessage({
  subject: "dependency-edge",
  capability: `architecture.boundaries.${definition.code.toLowerCase()}`,
  certainty: "deterministic",
  tags: ["architecture", "boundaries"],
  ...definition,
});

const coreBoundary = ({ activationValues, ...definition }: CoreBoundary) => boundary({
  certainty: "static-approximation",
  parametersSchema: closedParametersSchema({ activation: { type: "string", enum: activationValues } }),
  configuration: {
    architecture: {
      status: "declared",
      effects: definition.effects,
      reason: "This fixed core requirement applies to the resolved feature-layered role or an enabled layered or active auto package role; it does not depend on an integration choice.",
    },
  },
  details: definition.details,
  executors: [{
    provider: "monoatlas",
    integration: "custom-eslint-rule",
    rule: `local/${definition.executor}`,
    messageIds: ["violation"],
    file: "src/features/analysis/infrastructure/eslint/rules/architecture/core-boundaries.js",
  }],
  ...definition,
});

export const domainStateFramework = boundary({
  code: "BOUNDARY-014",
  summary: "Domain and pure shared code must not depend on state or workflow libraries.",
  reason: "State and workflow runtimes belong to application-facing modules; importing them into domain or pure shared code couples core logic to execution frameworks.",
  fix: "Keep domain and pure shared modules framework-independent. Pass required behavior through a small contract and use state or workflow libraries in the owning application or composition layer.",
  executors: [
    { provider: "eslint-plugin-boundaries", integration: "eslint-plugin", rule: "boundaries/dependencies", file: "src/features/analysis/infrastructure/eslint/create-config.js" },
    { provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/portable-domain-state-boundary", file: "src/features/analysis/infrastructure/eslint/rules/architecture/portable-domain-boundaries.js" },
  ],
});

export const domainApplicationStore = boundary({
  code: "BOUNDARY-015",
  summary: "Domain and pure shared code must not depend on an application store.",
  reason: "An application store owns application state and must not become a dependency of reusable domain or pure shared logic.",
  fix: "Pass the needed value or operation into the domain code through a framework-independent contract. Keep store access in application, UI, or composition code.",
  executors: [
    { provider: "eslint-plugin-boundaries", integration: "eslint-plugin", rule: "boundaries/dependencies", file: "src/features/analysis/infrastructure/eslint/create-config.js" },
    { provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/portable-domain-store-boundary", file: "src/features/analysis/infrastructure/eslint/rules/architecture/portable-domain-boundaries.js" },
  ],
});

export const featureAppComposition = boundary({
  code: "BOUNDARY-021",
  summary: "Feature modules must not depend on application composition.",
  reason: "Application composition owns repository-wide wiring. Feature modules need stable contracts that the application can assemble.",
  fix: "Move the wiring into the application and pass the required capability into the feature through its public contract.",
  executors: [{ provider: "eslint-plugin-boundaries", integration: "eslint-plugin", rule: "boundaries/dependencies", file: "src/features/analysis/infrastructure/eslint/create-config.js" }],
});

export const pureCodeSharedUi = boundary({
  code: "BOUNDARY-022",
  summary: "Domain, application and pure shared code must not depend on shared UI.",
  reason: "Shared UI is presentation code. Core and application logic must remain usable without importing presentation components.",
  fix: "Move shared behavior into a framework-independent module and let UI consume its public contract.",
  executors: [{ provider: "eslint-plugin-boundaries", integration: "eslint-plugin", rule: "boundaries/dependencies", file: "src/features/analysis/infrastructure/eslint/create-config.js" }],
});

export const uiTransport = boundary({
  code: "BOUNDARY-023",
  summary: "Domain, application, pure shared code and UI must not depend on shared transport.",
  reason: "Transport code performs infrastructure work. Keep network and transport operations behind application or infrastructure boundaries.",
  fix: "Move transport calls behind an application operation or infrastructure adapter, then pass the required data through a framework-independent contract.",
  executors: [{ provider: "eslint-plugin-boundaries", integration: "eslint-plugin", rule: "boundaries/dependencies", file: "src/features/analysis/infrastructure/eslint/create-config.js" }],
});

export const selectedIntegration = boundary({
  code: "BOUNDARY-024",
  summary: "Import an integration only when it is selected for the actual owner.",
  reason: "An integration package is available only to owners whose effective architecture selects it.",
  fix: "Select the integration for this owner or replace the import with the integration already selected in its architecture contract.",
  executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/library-integration-selected", messageIds: ["BOUNDARY-024"], file: "src/features/analysis/infrastructure/eslint/rules/architecture/library-boundaries.js" }],
});

export const integrationRole = boundary({
  code: "BOUNDARY-025",
  summary: "Import an active integration only from an allowed architecture role.",
  reason: "Each integration is restricted to the modules and roles that own its use and lifecycle.",
  fix: "Move the integration import into an allowed module or role and expose the needed capability through that owner's contract.",
  executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/library-integration-role", messageIds: ["BOUNDARY-025"], file: "src/features/analysis/infrastructure/eslint/rules/architecture/library-boundaries.js" }],
});

export const applicationPresentationBoundary = coreBoundary({
  code: "BOUNDARY-035",
  activationValues: ["application"],
  effects: ["application-presentation-boundary"],
  executor: "application-presentation-boundary",
  summary: "Application code must not depend on presentation framework packages, including their types.",
  reason: "Application contracts must stay usable without the presentation runtime, so UI types and behavior remain owned by the presentation layer.",
  fix: "Define application-owned data and operation contracts, then keep React and other presentation framework imports in the UI layer.",
  details: ["Recognizes React, React DOM, Radix UI, XState React, Lucide React and react-resizable-panels package roots and subpaths, including type-only dependencies; it does not classify every third-party package by purpose.", "Applies to resolved feature application roles and the application role of enabled layered or active auto packages."],
});

export const applicationTransportBoundary = coreBoundary({
  code: "BOUNDARY-036",
  activationValues: ["application"],
  effects: ["application-transport-boundary"],
  executor: "application-transport-boundary",
  summary: "Application code must not depend on client or server transport and persistence packages, including their types.",
  reason: "Use cases should depend on operations and data contracts while adapters own the concrete network and storage technologies.",
  fix: "Move concrete clients and persistence libraries into adapters, then inject application-owned operations and types into use cases.",
  details: ["Recognizes a bounded catalog of client and server HTTP frameworks, Node I/O builtins, database drivers, ORMs and persistence clients, including package subpaths and type-only dependencies; selected integrations retain their own activation and role rules.", "Applies to resolved feature application roles and the application role of enabled layered or active auto packages."],
});

export const coreDirectIo = coreBoundary({
  code: "BOUNDARY-037",
  activationValues: ["domain", "core"],
  effects: ["core-domain-direct-io", "core-shared-direct-io"],
  executor: "core-direct-io",
  subject: "external-effect",
  summary: "Domain and pure shared code must not perform recognized direct network or storage I/O.",
  reason: "Core calculations need their inputs supplied by callers so their results do not depend on external systems or execution timing.",
  fix: "Move network and storage operations to an adapter, then pass required values or operations through the owning application contract.",
  details: ["Recognizes supported direct network and storage APIs and statically traceable aliases; helper behavior and arbitrary wrappers remain outside this evidence.", "Applies to feature domain roles, pure shared roles and the domain role of enabled layered or active auto packages."],
});

export const applicationDirectIo = coreBoundary({
  code: "BOUNDARY-038",
  activationValues: ["application"],
  effects: ["application-direct-io"],
  executor: "application-direct-io",
  subject: "external-effect",
  summary: "Application code must perform external I/O through injected operations.",
  reason: "Use cases should coordinate application-owned operations without binding their implementation to a browser or server I/O API.",
  fix: "Move direct network and storage operations to an adapter and inject the required operation through the application contract.",
  details: ["Recognizes supported direct network and storage APIs and statically traceable aliases; indirect effects inside helper implementations are not proven.", "Applies to resolved feature application roles and the application role of enabled layered or active auto packages."],
});
