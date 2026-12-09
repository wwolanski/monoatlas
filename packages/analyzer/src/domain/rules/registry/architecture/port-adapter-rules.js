import { defineMessage } from "#src/domain/rules/registry/define-message.js";
import { closedParametersSchema } from "#src/domain/rules/registry/parameter-schemas.js";

const activationInputs = [
  { path: "architecture.features.<feature>.extensions.ports-and-adapters", role: "requirement-activation", description: "Activates this one requirement for the owning React feature; rule controls, severity and exceptions remain independent." },
  { path: "applications.<id>.architecture.modules.<module>.extensions.ports-and-adapters", role: "requirement-activation", description: "Activates this one requirement for the owning Node business module; rule controls, severity and exceptions remain independent." },
  { path: "resolved feature role, owner and boundary paths", role: "resolved-role", description: "Uses the shared architecture resolver so renamed boundaries and feature ownership retain their meaning." },
];

const dependencyInputs = [
  ...activationInputs,
  { path: "resolved local module dependency", role: "checker-facts", description: "Recognizes static imports, type imports, re-exports, literal dynamic imports and unshadowed require with a unique local target." },
];

function dependencyRule({ code, effect, summary, reason, fix, target, details }) {
  return defineMessage({
    code,
    parametersSchema: closedParametersSchema({ activation: { type: "string", minLength: 1 } }),
    subject: "dependency-edge",
    summary,
    reason,
    fix,
    certainty: "static-approximation",
    capability: `architecture.boundaries.${code.toLowerCase()}`,
    tags: ["architecture", "boundaries", "ports-and-adapters"],
    details: [details, "Unresolved and unsupported dependency forms are not reported as violations."],
    configuration: {
      architecture: {
        status: "declared",
        effects: [effect],
        reason: "The ports-and-adapters selection activates this independent dependency requirement for its owning feature.",
      },
      inputs: [
        ...dependencyInputs,
        { path: target, role: "checker-facts", description: "Identifies the target boundary relevant to this requirement." },
      ],
    },
    executors: [{
      provider: "repoatlas",
      integration: "custom-eslint-rule",
      rule: `local/${effect}`,
      messageIds: ["violation"],
      file: "src/infrastructure/eslint/rules/architecture/port-adapter-boundaries.js",
    }],
  });
}

export const portApplicationDependencies = dependencyRule({
  code: "BOUNDARY-040",
  effect: "port-application-dependencies",
  summary: "Outbound port contracts must not depend on their own application implementation.",
  reason: "A port defines the operation required by application; importing a use case or other application implementation reverses that contract boundary.",
  fix: "Keep the contract in application/ports and remove its dependency on application implementation. Make the use case depend on the port contract instead.",
  target: "resolved target within the owning feature application and application/ports boundary",
  details: "Checks dependencies originating within the owning feature's resolved application/ports boundary and targeting the same feature's application, including type-only dependencies.",
});

export const technicalApplicationDependencies = dependencyRule({
  code: "BOUNDARY-041",
  effect: "technical-application-dependencies",
  summary: "Technical API and storage code must not depend on its own application.",
  reason: "Transport and persistence mechanisms implement application needs through ports; direct application dependencies couple technical integration code to use cases.",
  fix: "Keep API and storage code independent of application. Declare the required operation in application/ports and implement it in adapters; retain separately classified cache and transport responsibilities in their selected roles.",
  target: "resolved target within the owning feature application boundary",
  details: "Checks dependencies from resolved technical API and storage responsibilities into their own application, excluding separately classified adapters, cache and transport responsibilities.",
});

export const adapterPrivacy = dependencyRule({
  code: "BOUNDARY-042",
  effect: "adapter-privacy",
  summary: "Concrete adapter implementations must remain private to adapters and composition.",
  reason: "Other feature code should depend on the application port, so the concrete mechanism can be replaced at composition without changing its callers.",
  fix: "Depend on the application port from this role and construct the concrete adapter in composition. Keep adapter-to-adapter imports within the adapters boundary; classified tests may exercise implementations directly.",
  target: "resolved target within the owning feature adapters boundary",
  details: "Checks imports into an owning feature's adapters boundary from production roles other than adapters and composition; classified tests are allowed.",
});

export const adapterPortDeclaration = defineMessage({
  code: "API-006",
  parametersSchema: closedParametersSchema({ activation: { type: "string", minLength: 1 } }),
  subject: "export-declaration",
  summary: "Exported adapter implementation points must declare at least one own port.",
  reason: "A resolved declaration makes the intended application contract explicit while keeping adapter identity local to its owning feature.",
  fix: "Annotate this exported adapter function, factory or value with at least one application port owned by the same feature, using a supported TypeScript type or JSDoc declaration. Keep private helpers unannotated.",
  certainty: "static-approximation",
  capability: "architecture.ports-and-adapters.adapter-port-declaration",
  tags: ["architecture", "api", "ports-and-adapters"],
  details: [
    "Checks recognized named exported functions, factories and values in the owning feature's adapters boundary when their supported declaration has no resolved own port.",
    "A recognized declaration does not prove type assignability, behavior, runtime wiring or reachability. Unsupported and unresolved forms remain unknown.",
  ],
  configuration: {
    architecture: {
      status: "declared",
      effects: ["adapter-port-declaration"],
      reason: "The ports-and-adapters selection activates this independent declaration requirement for recognized exported adapter points.",
    },
    inputs: [
      ...activationInputs,
      { path: "resolved feature adapters boundary and owner", role: "resolved-role", description: "Limits the obligation to recognized exported implementation points in the owning feature's adapters boundary." },
      { path: "adapter declaration and resolved port symbols", role: "checker-facts", description: "Recognizes supported TypeScript or JSDoc declarations and resolves port symbols to their owner and module." },
    ],
  },
  executors: [{
    provider: "repoatlas",
    integration: "custom-eslint-rule",
    rule: "local/adapter-port-declaration",
    messageIds: ["violation"],
    file: "src/infrastructure/eslint/rules/architecture/port-adapter-boundaries.js",
  }],
});
