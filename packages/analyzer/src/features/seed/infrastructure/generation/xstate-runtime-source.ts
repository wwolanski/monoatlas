import { renderSeedImportBlock } from "#src/features/seed/infrastructure/generation/seed-import-order.js";

const quote = JSON.stringify;
const imported = (path: string, names: string, type = false) => [path, `import ${type ? "type " : ""}{ ${names} } from ${quote(path)};`];

export function xstateTypesSource(owner: string): string {
  return `// workflow-engine=xstate; ${owner} workflow contract: one process run and the infrastructure effect composition supplies.
export interface WorkflowInput {
  readonly executeWorkflow: (request: string, attempt: number, signal: AbortSignal) => Promise<string>;
}
`;
}

export function xstateActorTypesSource(owner: string, machinePath: string): string {
  return `${renderSeedImportBlock([], [imported("xstate", "ActorRefFrom", true), imported(machinePath, "workflowMachine", true)])}

// Actor type for one ${owner} workflow instance; providers create and own the actor lifetime.
export type WorkflowActor = ActorRefFrom<typeof workflowMachine>;
`;
}

export function xstateMachineSource(owner: string, typesPath: string): string {
  return `${renderSeedImportBlock([imported("xstate", "assign, fromPromise, setup")], [
    imported("xstate", "SnapshotFrom", true),
    imported(typesPath, "WorkflowInput", true),
  ])}

// ${owner} workflow machine: process status and transitions live here; domain data and server cache have separate owners.
// START begins an invocation, RETRY begins a failed operation again, and CANCEL exits the invoked state.
interface WorkflowContext extends WorkflowInput {
  readonly request: string;
  readonly attempt: number;
  readonly result: string | null;
  readonly error: string | null;
}

type WorkflowEvent =
  | { readonly type: "START"; readonly request: string }
  | { readonly type: "RETRY" }
  | { readonly type: "CANCEL" };

export const workflowMachine = setup({
  types: {
    context: {} as WorkflowContext,
    events: {} as WorkflowEvent,
    input: {} as WorkflowInput,
  },
  actors: {
    executeWorkflow: fromPromise<string, Pick<WorkflowContext, "executeWorkflow" | "request" | "attempt">>(
      ({ input, signal }) => input.executeWorkflow(input.request, input.attempt, signal),
    ),
  },
  actions: {
    startRequest: assign(({ event }) => event.type === "START"
      ? { request: event.request, attempt: 1, result: null, error: null }
      : {}),
    retryRequest: assign(({ context }) => ({ attempt: context.attempt + 1, result: null, error: null })),
  },
}).createMachine({
  id: "workflow",
  initial: "idle",
  context: ({ input }) => ({ ...input, request: "", attempt: 0, result: null, error: null }),
  states: {
    idle: { on: { START: { target: "running", actions: "startRequest" } } },
    running: {
      invoke: {
        id: "execute-workflow",
        src: "executeWorkflow",
        input: ({ context }) => ({ executeWorkflow: context.executeWorkflow, request: context.request, attempt: context.attempt }),
        onDone: { target: "success", actions: assign({ result: ({ event }) => event.output }) },
        onError: {
          target: "failure",
          actions: assign({ error: ({ event }) => event.error instanceof Error ? event.error.message : "Workflow failed. Retry the operation." }),
        },
      },
      // Leaving this state stops the invoked actor, aborts its signal and discards late results.
      on: { CANCEL: { target: "cancelled" } },
    },
    success: { on: { START: { target: "running", actions: "startRequest" } } },
    failure: {
      on: {
        RETRY: { target: "running", actions: "retryRequest" },
        START: { target: "running", actions: "startRequest" },
      },
    },
    cancelled: { on: { START: { target: "running", actions: "startRequest" } } },
  },
});

type WorkflowSnapshot = SnapshotFrom<typeof workflowMachine>;

export const selectWorkflowStatus = (snapshot: WorkflowSnapshot): WorkflowSnapshot["value"] => snapshot.value;
export const selectWorkflowResult = (snapshot: WorkflowSnapshot): string | null => snapshot.context.result;
export const selectWorkflowError = (snapshot: WorkflowSnapshot): string | null => snapshot.context.error;
`;
}

export function xstateEffectSource(owner: string, typesPath: string, exampleSet: string | null = null): string {
  if (exampleSet === "order-fulfillment") return `import type { WorkflowInput } from ${quote(typesPath)};

// ${owner} fulfillment example: substitute the inventory and carrier ports in the infrastructure adapter.
// Honor AbortSignal so cancelling a process stops pending fulfillment work.
export const executeWorkflow: WorkflowInput["executeWorkflow"] = (orderId, attempt, signal) => new Promise((resolve, reject) => {
  if (signal.aborted) { reject(new Error("Fulfillment cancelled.")); return; }
  const timer = setTimeout(() => {
    signal.removeEventListener("abort", abort);
    if (orderId === "retry-order-1007" && attempt === 1) reject(new Error("Inventory confirmation timed out. Retry the order fulfillment."));
    else resolve("Order " + orderId + " fulfilled.");
  }, 150);
  function abort(): void {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    reject(new Error("Fulfillment cancelled."));
  }
  signal.addEventListener("abort", abort, { once: true });
});
`;
  return `import type { WorkflowInput } from ${quote(typesPath)};

// ${owner} infrastructure adapter: replace this local demo with the real port implementation.
// Honor AbortSignal so leaving the workflow's running state stops pending work.
export const executeWorkflow: WorkflowInput["executeWorkflow"] = (request, attempt, signal) => new Promise((resolve, reject) => {
  if (signal.aborted) { reject(new Error("Workflow cancelled.")); return; }
  const timer = setTimeout(() => {
    signal.removeEventListener("abort", abort);
    if (request === "fail" && attempt === 1) reject(new Error("The demo operation failed. Retry to complete it."));
    else resolve("Completed: " + request);
  }, 150);
  function abort(): void {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    reject(new Error("Workflow cancelled."));
  }
  signal.addEventListener("abort", abort, { once: true });
});
`;
}

export function xstateContextSource(owner: string, actorTypesPath: string): string {
  return `${renderSeedImportBlock([imported("react", "createContext")], [imported(actorTypesPath, "WorkflowActor", true)])}

// ${owner} workflow context carries the actor created by its composition provider to UI bindings.
export const WorkflowContext = createContext<WorkflowActor | null>(null);
`;
}

export function xstateActorProviderSource(owner: string, contextPath: string, actorTypesPath: string): string {
  return `${renderSeedImportBlock([imported(contextPath, "WorkflowContext")], [
    imported("react", "ReactElement, ReactNode", true), imported(actorTypesPath, "WorkflowActor", true),
  ])}

interface WorkflowProviderProps {
  children?: ReactNode;
  actor: WorkflowActor;
}

export function WorkflowActorProvider({ children, actor }: WorkflowProviderProps): ReactElement {
  // ${owner} UI runtime only carries the actor supplied by composition; it does not create workflow lifecycle or effects.
  return <WorkflowContext.Provider value={actor}>{children}</WorkflowContext.Provider>;
}
`;
}

export function xstateCompositionProviderSource(owner: string, contextProviderPath: string, machinePath: string, effectPath: string, typesPath: string): string {
  return `${renderSeedImportBlock([
    imported("@xstate/react", "useActorRef"), imported(contextProviderPath, "WorkflowActorProvider"),
    imported(machinePath, "workflowMachine"), imported(effectPath, "executeWorkflow as defaultExecuteWorkflow"),
  ], [
    imported("react", "ReactElement, ReactNode", true), imported(typesPath, "WorkflowInput", true),
  ])}

interface WorkflowProviderProps {
  children?: ReactNode;
  executeWorkflow?: WorkflowInput["executeWorkflow"];
}

export function WorkflowProvider({ children, executeWorkflow = defaultExecuteWorkflow }: WorkflowProviderProps): ReactElement {
  // ${owner} composition owns one actor and its injected infrastructure effect per feature instance.
  // Unmount stops the actor and aborts its current invocation; remount to start a fresh workflow lifetime.
  const actor = useActorRef(workflowMachine, { input: { executeWorkflow } });
  return <WorkflowActorProvider actor={actor}>{children}</WorkflowActorProvider>;
}
`;
}

export function xstateBindingSource(owner: string, hookPlacement: string, contextPath: string, machinePath: string, actorTypesPath: string): string {
  return `${renderSeedImportBlock([
    imported("@xstate/react", "useSelector"), imported("react", "useContext"),
    imported(contextPath, "WorkflowContext"),
    imported(machinePath, "selectWorkflowError, selectWorkflowResult, selectWorkflowStatus"),
  ], [imported(actorTypesPath, "WorkflowActor", true)])}

// ${owner} workflow UI hooks (${hookPlacement} hook placement) subscribe to status, result and error; actor creation stays in composition.
export function useWorkflowActor(): Pick<WorkflowActor, "send" | "getSnapshot" | "subscribe"> {
  const actor = useContext(WorkflowContext);
  if (!actor) throw new Error("Render this consumer inside WorkflowProvider for its feature instance.");
  return actor;
}

export function useWorkflowStatus(): ReturnType<typeof selectWorkflowStatus> {
  return useSelector(useWorkflowActor(), selectWorkflowStatus);
}

export function useWorkflowResult(): string | null {
  return useSelector(useWorkflowActor(), selectWorkflowResult);
}

export function useWorkflowError(): string | null {
  return useSelector(useWorkflowActor(), selectWorkflowError);
}
`;
}

export function xstatePanelSource(owner: string, bindingPath: string, exampleSet: string | null = null): string {
  if (exampleSet === "order-fulfillment") return `${renderSeedImportBlock([
    imported(bindingPath, "useWorkflowActor, useWorkflowError, useWorkflowResult, useWorkflowStatus"),
  ], [imported("react", "ReactElement", true)])}

// Selected order-fulfillment scenario: the actor owns process status and receives only order references.
export function OrderFulfillmentPanel(): ReactElement {
  const actor = useWorkflowActor();
  const status = useWorkflowStatus();
  const result = useWorkflowResult();
  const error = useWorkflowError();
  return <section aria-label=${quote(`${owner} order fulfillment`)}>
    <h2>Order fulfillment</h2>
    <p role="status">{status}{result ? ": " + result : ""}</p>
    {error && <p role="alert">{error}</p>}
    <button type="button" disabled={status === "running"} onClick={() => actor.send({ type: "START", request: "order-1042" })}>Fulfill order 1042</button>
    <button type="button" disabled={status === "running"} onClick={() => actor.send({ type: "START", request: "retry-order-1007" })}>Fulfill order 1007</button>
    <button type="button" disabled={status !== "failure"} onClick={() => actor.send({ type: "RETRY" })}>Retry fulfillment</button>
    <button type="button" disabled={status !== "running"} onClick={() => actor.send({ type: "CANCEL" })}>Cancel fulfillment</button>
  </section>;
}
`;
  return `${renderSeedImportBlock([
    imported(bindingPath, "useWorkflowActor, useWorkflowError, useWorkflowResult, useWorkflowStatus"),
  ], [imported("react", "ReactElement", true)])}

// Optional ${owner} workflow UI example. The panel sends events; the actor and process state live in the provider.
export function WorkflowPanel(): ReactElement {
  const actor = useWorkflowActor();
  const status = useWorkflowStatus();
  const result = useWorkflowResult();
  const error = useWorkflowError();
  return <section aria-label=${quote(`${owner} workflow`)}>
    <h2>Workflow</h2>
    <p role="status">{status}{result ? ": " + result : ""}</p>
    {error && <p role="alert">{error}</p>}
    <button type="button" disabled={status === "running"} onClick={() => actor.send({ type: "START", request: "example" })}>Start workflow</button>
    <button type="button" disabled={status === "running"} onClick={() => actor.send({ type: "START", request: "fail" })}>Start failing workflow</button>
    <button type="button" disabled={status !== "failure"} onClick={() => actor.send({ type: "RETRY" })}>Retry workflow</button>
    <button type="button" disabled={status !== "running"} onClick={() => actor.send({ type: "CANCEL" })}>Cancel workflow</button>
  </section>;
}
`;
}
