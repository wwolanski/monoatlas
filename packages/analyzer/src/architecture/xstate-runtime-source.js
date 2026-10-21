import { renderSeedImportBlock } from "#src/architecture/seed-import-order.js";

const quote = JSON.stringify;
const imported = (path, names, type = false) => [path, `import ${type ? "type " : ""}{ ${names} } from ${quote(path)};`];

export function xstateTypesSource() {
  return `// Effects belong to infrastructure and are injected by composition.
export interface WorkflowInput {
  readonly executeWorkflow: (request: string, attempt: number, signal: AbortSignal) => Promise<string>;
}
`;
}

export function xstateActorTypesSource(machinePath) {
  return `${renderSeedImportBlock([], [imported("xstate", "ActorRefFrom", true), imported(machinePath, "workflowMachine", true)])}

export type WorkflowActor = ActorRefFrom<typeof workflowMachine>;
`;
}

export function xstateMachineSource(typesPath) {
  return `${renderSeedImportBlock([imported("xstate", "assign, fromPromise, setup")], [
    imported("xstate", "SnapshotFrom", true),
    imported(typesPath, "WorkflowInput", true),
  ])}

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

export function xstateEffectSource(typesPath) {
  return `import type { WorkflowInput } from ${quote(typesPath)};

// Editable local adapter: replace this effect with a real port implementation.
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

export function xstateContextSource(actorTypesPath) {
  return `${renderSeedImportBlock([imported("react", "createContext")], [imported(actorTypesPath, "WorkflowActor", true)])}

export const WorkflowContext = createContext<WorkflowActor | null>(null);
`;
}

export function xstateProviderSource(contextPath, machinePath, effectPath, typesPath) {
  return `${renderSeedImportBlock([
    imported("@xstate/react", "useActorRef"), imported(contextPath, "WorkflowContext"),
    imported(machinePath, "workflowMachine"), imported(effectPath, "executeWorkflow as defaultExecuteWorkflow"),
  ], [imported("react", "ReactElement, ReactNode", true), imported(typesPath, "WorkflowInput", true)])}

interface WorkflowProviderProps {
  children?: ReactNode;
  executeWorkflow?: WorkflowInput["executeWorkflow"];
}

export function WorkflowProvider({ children, executeWorkflow = defaultExecuteWorkflow }: WorkflowProviderProps): ReactElement {
  // Each mounted feature owns an actor. The hook starts it and stops it on unmount.
  // Input belongs to this lifetime; remount the provider to replace the effect.
  const actor = useActorRef(workflowMachine, { input: { executeWorkflow } });
  return <WorkflowContext.Provider value={actor}>{children}</WorkflowContext.Provider>;
}
`;
}

export function xstateBindingSource(contextPath, machinePath, actorTypesPath) {
  return `${renderSeedImportBlock([
    imported("@xstate/react", "useSelector"), imported("react", "useContext"),
    imported(contextPath, "WorkflowContext"),
    imported(machinePath, "selectWorkflowError, selectWorkflowResult, selectWorkflowStatus"),
  ], [imported(actorTypesPath, "WorkflowActor", true)])}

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

export function xstatePanelSource(owner, bindingPath) {
  return `${renderSeedImportBlock([
    imported(bindingPath, "useWorkflowActor, useWorkflowError, useWorkflowResult, useWorkflowStatus"),
  ], [imported("react", "ReactElement", true)])}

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
