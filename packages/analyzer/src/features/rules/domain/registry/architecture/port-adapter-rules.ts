import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import { closedParametersSchema } from "#src/features/rules/domain/registry/parameter-schemas.js";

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

const executor = (effect: string) => ({
  provider: "monoatlas",
  integration: "custom-eslint-rule",
  rule: `local/${effect}`,
  messageIds: ["violation"],
  file: "src/features/analysis/infrastructure/eslint/rules/architecture/port-adapter-boundaries.js",
});

const operationExecutor = (rule: string) => ({
  provider: "monoatlas",
  integration: "native",
  rule,
  file: "src/features/analysis/composition/workspace-client-analysis.js",
});

interface DependencyRule {
  code: string;
  effect: string;
  summary: string;
  reason: string;
  fix: string;
  target: string;
  details: string;
  directional?: boolean;
}

function dependencyRule({ code, effect, summary, reason, fix, target, details, directional = false }: DependencyRule) {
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
    provider: "monoatlas",
    integration: "custom-eslint-rule",
    rule: "local/adapter-port-declaration",
    messageIds: ["violation"],
    file: "src/features/analysis/infrastructure/eslint/rules/architecture/port-adapter-boundaries.js",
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
  fix: "Pass a same-owner adapter, composition provider, or application factory result that declares the required outbound port, or forward a value typed with that port from the composition entry's input.",
  certainty: "static-approximation",
  capability: "architecture.ports-and-adapters.composition-port-bindings",
  tags: ["architecture", "boundaries", "ports-and-adapters", "composition"],
  details: [
    "Checks explicitly configured named exports in the owning feature or module composition boundary. The owner selects entries with rules.BOUNDARY-063.options.entries, each containing a repository-relative file and export name.",
    "Recognizes explicitly typed same-owner ports, adapter values and factory results, application factories returning the port, statically identifiable composition callable constants and factories with explicit port types, and local constants.",
    "Recognizes forwarded typed inputs, including intersections that explicitly name the required port and parameters whose types are declared by an unambiguous non-generic contextual function or object method signature.",
    "Recognizes dependency fields in non-generic interfaces whose named bases resolve to non-generic interfaces with unambiguous member declarations.",
    "A recognized missing or mismatched binding is a violation. Configured exports and bindings that cannot be traced produce a warning and unknown coverage. Static source evidence does not establish runtime reachability or behavior.",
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
      { path: "typed application port parameters and composition arguments", role: "checker-facts", description: "Connects required outbound ports to recognized adapter declarations, application factories, composition providers, local values, or forwarded typed inputs." },
    ],
  },
  executors: [{
    provider: "monoatlas",
    integration: "native",
    rule: "port-adapter-bindings",
    file: "src/features/analysis/composition/workspace-client-analysis.js",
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

export const inboundPortApplicationImplementation = defineMessage({
  code: "API-011",
  parametersSchema: closedParametersSchema({ activation: { type: "string", minLength: 1 } }),
  subject: "export-declaration",
  summary: "Each inbound port operation must have a named application implementation.",
  reason: "Inbound ports describe the operations application provides, so readers need a stable application symbol that implements each declared operation.",
  fix: "Type the named application implementation with this inbound port or its indexed operation type and connect it to the inbound adapter in composition. If the operation is supplied from outside this application, place its contract at the boundary that consumes it.",
  certainty: "static-approximation",
  capability: "architecture.ports-and-adapters.inbound-port-implementation",
  tags: ["architecture", "api", "ports-and-adapters"],
  details: [
    "Checks supported operation declarations in directional application/ports/in files against named declarations in the same owner's application boundary.",
    "Recognizes explicit annotations, class implements, factory return types, satisfies on returned values, and named callbacks returned from a factory. A callable result type that is used only inside another inbound port's return signature does not establish a separate obligation.",
    "Static symbol matching does not establish assignability, runtime wiring or behavior.",
  ],
  configuration: {
    architecture: { status: "declared", effects: ["inbound-port-application-implementation"],
      reason: "Directional owners require each inbound application contract to identify its application implementation." },
    inputs: [...activationInputs, ...directionalInputs,
      { path: "resolved inbound port operations and application declarations", role: "checker-facts", description: "Matches supported operation names and signatures to named application implementations under the same owner." }],
  },
  executors: [operationExecutor("inbound-port-application-implementation")],
});

export const providerPublicOperationSignature = defineMessage({
  code: "API-012",
  parametersSchema: closedParametersSchema({ activation: { type: "string", minLength: 1 } }),
  subject: "export-declaration",
  summary: "Public application operations must not expose their provider's outbound ports.",
  reason: "A module's public business contract should describe its own operation without leaking the external capabilities its implementation needs.",
  fix: "Keep outbound port parameters on the private application implementation and expose a public operation signature that contains only the provider's business contract.",
  certainty: "static-approximation",
  capability: "architecture.ports-and-adapters.public-operation-signature",
  tags: ["architecture", "api", "ports-and-adapters"],
  details: [
    "Checks public runtime operations declared in the application layer or directly at the public entry. Follows supported aliases and re-exports to their declarations. Composition entry re-exports can expose the dependencies they wire.",
    "Follows explicit parameter and return types, including supported nested object types, named aliases and re-exports. Inferred signatures and dynamic exports may require manual inspection.",
  ],
  configuration: {
    architecture: { status: "declared", effects: ["provider-public-operation-signature"],
      reason: "Directional provider modules keep their outbound implementation requirements behind their public application operations." },
    inputs: [...activationInputs, ...directionalInputs,
      { path: "rules.BOUNDARY-007.options.entrypoints", role: "public-entry-contract", description: "Selects which entrypoint filenames expose the React provider's public operations." },
      { path: "resolved provider public entry and exported application operation signatures", role: "checker-facts", description: "Finds public runtime operations and resolves parameter and return types to same-owner outbound ports." }],
  },
  executors: [operationExecutor("provider-public-operation-signature")],
});

function filenameRule(noun: "port" | "adapter", code: string) {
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
