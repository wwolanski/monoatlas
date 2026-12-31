import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

type RealizationRule = {
  code: string;
  extension: string;
  summary: string;
  reason: string;
  fix: string;
  details: string;
  executor?: "port-realization";
};

function implementationRule({ code, extension, summary, reason, fix, details, executor }: RealizationRule) {
  return defineMessage({
    code, subject: "source-code", summary, reason, fix,
    capability: `architecture.realization.${code.toLowerCase()}`,
    certainty: "static-approximation",
    parametersSchema: {
      type: "object", properties: {
        extension: { const: extension },
        mechanism: { anyOf: [{ type: "string", minLength: 1 }, { type: "null" }] },
      }, required: ["extension", "mechanism"], additionalProperties: false,
    },
    configuration: {
      architecture: { status: "unmapped", effects: [], reason: "The resolved extension declaration directly establishes this obligation." },
      inputs: [
        { path: "applications.<id>.architecture", role: "requirement-activation", description: `The effective ${extension} declaration in the application or its concrete feature or module.` },
        { path: "packages.<id>.architecture", role: "requirement-activation", description: `The effective ${extension} declaration in the package or its concrete feature.` },
        { path: "resolved production sources and value relationships", role: "checker-facts", description: "Owned definition paths, eligible consumers and recognized runtime relationships." },
      ],
    },
    details: [details],
    executors: [{ provider: "monoatlas", integration: "native", rule: executor ?? "extension-realization",
      file: executor === "port-realization" ? "src/features/analysis/composition/workspace-port-realization.js"
        : "src/features/analysis/composition/workspace-extension-realization.js" }],
  });
}

export const extensionRealizationMessages = {
  portableUiSources: defineMessage({
    code: "STRUCTURE-015",
    subject: "source-code",
    summary: "A declared portable UI role must contain a production implementation.",
    reason: "A portable UI declaration assigns ownership of presentation to this role.",
    fix: "Implement the UI in the configured UI layer. Add or move a production presentation source into that layer.",
    capability: "architecture.portable.ui-realization",
    certainty: "static-approximation",
    parametersSchema: {
      type: "object", properties: { extension: { const: "ui" } }, required: ["extension"], additionalProperties: false,
    },
    configuration: {
      architecture: { status: "unmapped", effects: [], reason: "The resolved portable UI extension and package layout directly establish this obligation." },
      inputs: [
        { path: "packages.<id>.architecture.decisions.portable.extensions.ui", role: "requirement-activation", description: "Selects the UI role of a layered package." },
        { path: "packages.<id>.architecture.features.<feature>.decisions.portable.extensions.ui", role: "requirement-activation", description: "Selects the UI role of a package feature." },
        { path: "portable UI source inventory", role: "checker-facts", description: "The production runtime declarations in the resolved UI layer." },
      ],
    },
    details: ["Recognizes executable declarations in the configured production UI directory. Type-only exports, empty bodies, tests and tooling files provide no implementation evidence. An incomplete inventory limits conclusions about absence."],
    executors: [{ provider: "monoatlas", integration: "native", rule: "extension-realization",
      file: "src/features/analysis/composition/workspace-extension-realization.js" }],
  }),
  clientStateDefinition: implementationRule({
    code: "STATE-014", extension: "client-state", summary: "Declared application state must have an owned state definition.",
    reason: "The application state declaration assigns responsibility for persistent feature data and transitions.",
    fix: "Implement an application state definition using the selected engine in the feature's configured store role.",
    details: "Recognizes a selected engine's state creation patterns and bounded custom definitions in the declared role. Type declarations alone provide no runtime definition.",
  }),
  clientStateUse: implementationRule({
    code: "STATE-015", extension: "client-state", summary: "Declared application state must have a production consumer.",
    reason: "An application state definition fulfills the declared responsibility when feature behavior reads, subscribes to or updates its state.",
    fix: "Connect a production application or binding operation to the owned store instance.",
    details: "Follows recognized value paths to state operations within the owning production scope. Arbitrary injection and runtime registration can remain unresolved.",
  }),
  uiStateDefinition: implementationRule({
    code: "STATE-016", extension: "ui-state", summary: "Declared UI state must have an owned state definition.",
    reason: "The UI state role owns state shared by multiple UI consumers.",
    fix: "Implement the selected UI state engine in the configured UI store role.",
    details: "The state must originate from the declared UI store role. Individual component drafts and type files have separate responsibilities.",
  }),
  uiStateUse: implementationRule({
    code: "STATE-017", extension: "ui-state", summary: "Declared UI state must have a production consumer.",
    reason: "Shared UI state must participate in the view behavior it owns.",
    fix: "Connect a UI binding or component to the owned store through the selected state runtime.",
    details: "Recognizes supported state operations on the selected instance. The provider alone establishes an available value for possible consumption.",
  }),
  globalStateDefinition: implementationRule({
    code: "STATE-018", extension: "global-state", summary: "Declared global state must have an application-owned state definition.",
    reason: "One application owns the global data shared by its features.",
    fix: "Define global state in the application's configured global store role with the selected engine.",
    details: "Checks the owning application; identically named stores in other applications have independent evidence.",
  }),
  globalStateUse: implementationRule({
    code: "STATE-019", extension: "global-state", summary: "Declared global state must have a production consumer in its application.",
    reason: "The global store is responsible for data used by actual application behavior.",
    fix: "Connect an application operation or feature binding to the owning application's global store.",
    details: "Requires observed production state access. Store creation and usage in another application supply independent evidence.",
  }),
  workflowDefinition: implementationRule({
    code: "STATE-020", extension: "workflow-state", summary: "Declared workflow state must have an owned process definition.",
    reason: "The declared workflow role owns the process and its transitions.",
    fix: "Define a state machine or custom transition process in the configured workflow scope using the selected engine.",
    details: "Recognizes configured workflow definition forms and explicit transition contracts. Arbitrary dynamic factories may be unresolved.",
  }),
  workflowUse: implementationRule({
    code: "STATE-021", extension: "workflow-state", summary: "Declared workflow state must participate in production behavior.",
    reason: "An unused workflow definition does not coordinate the process assigned to its owner.",
    fix: "Connect the machine to its production actor, event handler or state consumer.",
    details: "Looks for observed production value use of the owned workflow definition. Library imports and tests alone provide no process evidence.",
  }),
  backendDefinition: implementationRule({
    code: "API-029", extension: "backend-integration", summary: "Declared backend integration must have an owned transport operation.",
    reason: "The feature owns how its operations communicate with the backend.",
    fix: "Implement an operation in the configured API role that calls the selected transport client.",
    details: "Recognizes supported transport calls within the owned integration role. DTO declarations and a shared client alone provide no operation.",
  }),
  backendUse: implementationRule({
    code: "API-030", extension: "backend-integration", summary: "Declared backend integration must have a production caller.",
    reason: "A backend operation realizes the integration when production behavior uses that operation.",
    fix: "Connect a production adapter or composition path to the owned API operation.",
    details: "Follows recognized value references and invocations. Calling a neighboring feature's public service supplies evidence for its own operation.",
  }),
  cacheDefinition: implementationRule({
    code: "API-031", extension: "server-cache", summary: "Declared remote cache must have an owned cache operation for an API resource.",
    reason: "The selected cache owns the remote result and its invalidation policy.",
    fix: "Create a query, mutation or custom cache operation tied to the owned backend operation in the configured cache role.",
    details: "A cache client or provider alone supplies no operation. Supported query and custom cache forms require an observable API relationship.",
  }),
  cacheUse: implementationRule({
    code: "API-032", extension: "server-cache", summary: "Declared remote cache must have a production consumer.",
    reason: "A declared cache operation must participate in reading or updating the resource it owns.",
    fix: "Connect production behavior to the configured cache operation.",
    details: "Requires an observed value from the owned cache operation to reach compatible production code. Dynamic bindings may be unresolved.",
  }),
  portableReactUse: implementationRule({
    code: "REACT-043", extension: "react", summary: "Declared portable React must have production use in its configured scope.",
    reason: "The portable React declaration assigns React behavior to these source roots.",
    fix: "Implement React presentation in the configured UI layer or portable source roots.",
    details: "Recognizes statically named React APIs and JSX reachable from production declarations. Installed manifests alone provide no use evidence.",
  }),
  portDefinition: implementationRule({
    code: "API-027", extension: "ports-and-adapters", executor: "port-realization",
    summary: "Declared ports and adapters must have at least one owned operational port.",
    reason: "An operational contract establishes the behavior available at the architectural boundary.",
    fix: "Declare a port with a callable operation in the owner's configured port directory and direction.",
    details: "Recognizes callable type declarations, method signatures and statically resolved type projections. Markers, DTOs and empty types provide no operational contract.",
  }),
  portUse: implementationRule({
    code: "API-028", extension: "ports-and-adapters", executor: "port-realization",
    summary: "Declared ports and adapters must have a production use of an owned port.",
    reason: "The port participates in the architecture when a production path invokes its operation.",
    fix: "Connect an owned operation to its port through an authorized application or adapter path.",
    details: "Looks for statically recognized calls and forwarding relationships. A type reference, import or test supplies no production invocation.",
  }),
  portProvider: implementationRule({
    code: "BOUNDARY-077", extension: "ports-and-adapters", executor: "port-realization",
    summary: "Each observed required port dependency must bind a compatible implementation.",
    reason: "A usable port relationship requires the composition path to supply the dependency declared by its consumer.",
    fix: "Bind an implementation for the exact port in an allowed composition. Use the provider's public entry when it belongs to another owner.",
    details: "Checks recognized required dependency bindings and preserves uncertainty for dynamic providers. Explicit BOUNDARY-063 entries own their overlapping findings; legal omissions of optional dependencies are accepted.",
  }),
};
