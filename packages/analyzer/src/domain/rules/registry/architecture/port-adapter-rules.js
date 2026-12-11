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

const directionalInputs = [
  { path: "architecture.features.<feature>.decisions.ports-and-adapters-layout", role: "requirement-activation", description: "Activates this requirement for a React feature that selects directional ports and adapters." },
  { path: "applications.<id>.architecture.modules.<module>.decisions.ports-and-adapters-layout", role: "requirement-activation", description: "Activates this requirement for a Node module that selects directional ports and adapters." },
];

const executor = (effect) => ({
  provider: "repoatlas",
  integration: "custom-eslint-rule",
  rule: `local/${effect}`,
  messageIds: ["violation"],
  file: "src/infrastructure/eslint/rules/architecture/port-adapter-boundaries.js",
});

function dependencyRule({ code, effect, summary, reason, fix, target, details, directional = false }) {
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
        ...(directional ? directionalInputs : []),
        { path: target, role: "checker-facts", description: "Identifies the target boundary relevant to this requirement." },
      ],
    },
    executors: [executor(effect)],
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

const compositionEntriesSchema = {
  type: "array",
  uniqueItems: true,
  items: {
    type: "object",
    additionalProperties: false,
    required: ["file", "export"],
    properties: {
      file: {
        type: "string",
        minLength: 1,
        pattern: "^(?!/)(?!.*(?:^|/)(?:\\.|\\.\\.)(?:/|$))(?!.*[\\\\:*?{}\\[\\]])[^/]+(?:/[^/]+)*\\.[cm]?[jt]sx?$",
      },
      export: { type: "string", pattern: "^[A-Za-z_$][\\w$]*$" },
    },
  },
};

export const compositionPortBindings = defineMessage({
  code: "BOUNDARY-063",
  parametersSchema: closedParametersSchema({ activation: { type: "string", minLength: 1 } }),
  subject: "api-call",
  summary: "Configured composition entries must bind required outbound ports.",
  reason: "A named composition entry makes it possible to trace which implementation an application operation receives through each required outbound port.",
  fix: "Pass an adapter or an application factory result that declares the required outbound port, or forward a value typed with that port from the composition entry's input.",
  certainty: "static-approximation",
  capability: "architecture.ports-and-adapters.composition-port-bindings",
  tags: ["architecture", "boundaries", "ports-and-adapters", "composition"],
  details: [
    "Checks explicitly configured named exports in the owning feature or module composition boundary. The owner selects entries with rules.BOUNDARY-063.options.entries, each containing a repository-relative file and export name.",
    "Recognizes explicitly typed same-owner ports, adapter values and factory results, application factories returning the port, local constants, and forwarded typed inputs.",
    "A violation requires a recognized application call that omits a required port or passes a recognized adapter for a different port. Unresolved, dynamic, and unsupported bindings remain unknown. A recognized binding describes static source evidence and does not prove runtime reachability or behavior.",
  ],
  configuration: {
    optionsSchema: {
      type: "object",
      additionalProperties: false,
      properties: { entries: compositionEntriesSchema },
    },
    architecture: {
      status: "declared",
      effects: ["composition-port-bindings"],
      reason: "The ports-and-adapters extension makes this requirement available for explicitly configured composition exports, independently of flat or directional layout.",
    },
    inputs: [
      ...activationInputs,
      { path: "rules.BOUNDARY-063.options.entries[]", role: "composition-entry", description: "Explicitly selects each repository-relative composition file and named export to inspect for this owner." },
      { path: "resolved owner composition boundary", role: "resolved-role", description: "Restricts each configured entry to the composition role of the matching feature or server module." },
      { path: "typed application port parameters and composition arguments", role: "checker-facts", description: "Connects required outbound ports to recognized adapter declarations, local values, or forwarded typed inputs." },
    ],
  },
  executors: [{
    provider: "repoatlas",
    integration: "native",
    rule: "port-adapter-bindings",
    file: "src/composition/workspace-client-analysis.js",
  }],
});

export const adapterPortDirection = dependencyRule({
  code: "BOUNDARY-059",
  effect: "adapter-port-direction",
  directional: true,
  summary: "Adapters must depend on ports of the same direction.",
  reason: "Inbound adapters drive application operations, while outbound adapters provide capabilities requested by application.",
  fix: "Use a port of the same direction as this adapter. Connect the two sides in composition.",
  target: "own directional port boundary",
  details: "Checks resolved imports and re-exports from a directional adapter to an opposite-direction port of the same owner.",
});

export const adapterDirectionIsolation = dependencyRule({
  code: "BOUNDARY-060",
  effect: "adapter-direction-isolation",
  directional: true,
  summary: "Inbound and outbound adapters must remain independent.",
  reason: "Composition connects entry points, application and concrete effects through their declared contracts.",
  fix: "Pass the required operation through a port and connect the adapters in composition.",
  target: "own adapter boundary of the opposite direction",
  details: "Checks resolved imports and re-exports between inbound and outbound adapters of the same owner.",
});

export const inboundPortApplicationDependencies = dependencyRule({
  code: "BOUNDARY-061",
  effect: "inbound-port-application-dependencies",
  directional: true,
  summary: "Inbound port contracts must not depend on their own application implementation.",
  reason: "Application implements the operations declared at its inbound boundary.",
  fix: "Declare the operation in the input port and have application implement it.",
  target: "own application implementation outside directional ports",
  details: "Checks resolved module dependencies from a declared inbound port into its own application.",
});

export const portDirectionIsolation = dependencyRule({
  code: "BOUNDARY-062",
  effect: "port-direction-isolation",
  directional: true,
  summary: "Inbound and outbound port contracts must remain independent.",
  reason: "The public operation contract and its external capability requirements can evolve independently.",
  fix: "Keep contracts for each direction independent. Put shared business types in domain.",
  target: "own port boundary of the opposite direction",
  details: "Checks resolved imports and re-exports between inbound and outbound ports of the same owner, including type-only dependencies.",
});

export const portAdapterDirectionPlacement = defineMessage({
  code: "STRUCTURE-008",
  parametersSchema: closedParametersSchema({ activation: { type: "string", minLength: 1 } }),
  subject: "directory-layout",
  summary: "Source files in directional port and adapter roots must have an in or out direction.",
  reason: "The selected direction determines which contract and dependency rules apply to the file.",
  fix: "Move this file into the appropriate in or out directory.",
  certainty: "deterministic",
  capability: "architecture.ports-and-adapters.direction-placement",
  tags: ["architecture", "ports-and-adapters"],
  details: ["Checks JavaScript and TypeScript source in the port and adapter roots. Empty directories and markers are optional."],
  configuration: {
    architecture: { status: "declared", effects: ["port-adapter-direction-placement"],
      reason: "The directional layout establishes source placement inside this owner's port and adapter roots." },
    inputs: [...activationInputs, ...directionalInputs],
  },
  executors: [executor("port-adapter-direction-placement")],
});

export const inboundAdapterPortDeclaration = defineMessage({
  code: "API-010",
  parametersSchema: closedParametersSchema({ activation: { type: "string", minLength: 1 } }),
  subject: "export-declaration",
  summary: "Exported inbound adapters must declare an inbound port owned by their feature or module.",
  reason: "A declared application capability makes the adapter's entry contract explicit.",
  fix: "Declare the input operation from application/ports/in on the adapter's supported signature and supply it from composition.",
  certainty: "static-approximation",
  capability: "architecture.ports-and-adapters.inbound-port-declaration",
  tags: ["architecture", "api", "ports-and-adapters"],
  details: ["Checks recognized named exported inbound adapter declarations. Static declaration evidence does not establish runtime wiring."],
  configuration: {
    architecture: { status: "declared", effects: ["inbound-adapter-port-declaration"],
      reason: "Directional inbound adapters must identify the application operations they drive." },
    inputs: [...activationInputs, ...directionalInputs,
      { path: "adapter signature and resolved port symbols", role: "checker-facts", description: "Uses supported static declarations, including typed application operations supplied by composition." }],
  },
  executors: [executor("inbound-adapter-port-declaration")],
});

function filenameRule(noun, code) {
  const effect = `${noun}-filename`;
  return defineMessage({
    code,
    parametersSchema: closedParametersSchema({ activation: { type: "string", minLength: 1 } }),
    subject: "directory-layout",
    summary: `Source filenames under ${noun}s must include "-${noun}".`,
    reason: `The filename identifies a ${noun} even when the file is opened outside its directory tree.`,
    fix: `Rename this source file to include "-${noun}" in its filename and update its imports.`,
    certainty: "deterministic",
    capability: `architecture.ports-and-adapters.${effect}`,
    tags: ["architecture", "ports-and-adapters"],
    details: ["Checks JavaScript and TypeScript source recursively in both supported layouts."],
    configuration: {
      architecture: { status: "declared", effects: [effect],
        reason: "The ports-and-adapters extension establishes filenames for this owner's declared source boundaries." },
      inputs: activationInputs,
    },
    executors: [executor(effect)],
  });
}

export const portFilename = filenameRule("port", "STRUCTURE-009");
export const adapterFilename = filenameRule("adapter", "STRUCTURE-010");
