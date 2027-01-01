import { beginRuleObservation } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { sharedRulePass } from "#src/features/analysis/infrastructure/eslint/rules/architecture/shared-rule-pass.js";
import { stateContext } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.js";
import { stateImports } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-imports.js";
import type { Origin } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-imports.types.js";
import type { Node, Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { stateApiDefinitions, stateEngineApiConflicts, stateRuntimeConflicts, globalStateDependencyConflicts } from "#src/features/architecture/index.js";
import { stateRequirementMessages } from "#src/features/rules/index.js";

const engineIds = [
  "state-001", "state-002", "state-003", "state-004", "state-005",
  "boundary-026", "boundary-027", "boundary-028", "boundary-029", "boundary-030",
];

type State = NonNullable<ReturnType<typeof stateContext>>;
type Emit = (id: string, data?: Record<string, string>) => void;

function emitRuntimeConflicts(state: State, origins: Origin[], responsibility: string, emit: Emit) {
  if (!state.node || responsibility !== "runtime") return;
  const runtimeOrigins = origins.filter((origin) => !origin.transparentReexport);
  const runtimeDependencies = runtimeOrigins.map((origin) => ({ ...origin, node: origin.file ? state.nodeFor(origin.file) : null }));
  if (!stateRuntimeConflicts(state.node, runtimeDependencies, state.apis)) return;
  for (const origin of runtimeOrigins) {
    const target = origin.file ? state.nodeFor(origin.file) : null;
    if (target?.statePolicy && (target.owner !== state.node.owner || target.statePolicy.module !== state.policy?.module)) emit("boundary-028");
    if (target?.statePolicy && target.owner === state.node.owner && target.statePolicy.module === state.policy?.module &&
        !["store", "action", "runtime"].includes(target.statePolicy.responsibility)) emit("boundary-029");
    if (origin.file && !target?.statePolicy) emit("boundary-029");
    if (origin.package) {
      const definitions = stateApiDefinitions(origin, state.apis);
      if (!definitions.length || definitions.some((api) => api.engine !== "react" || !["binding", "lifecycle"].includes(api.kind))) emit("boundary-030");
    }
  }
}

function emitApiConflicts(state: State, responsibility: string, origin: Origin, api: ReturnType<typeof stateApiDefinitions>[number], emit: Emit) {
  const importedApi = `${origin.package}:${origin.name}${origin.trail?.length ? `.${origin.trail.join(".")}` : ""}`;
  const detail = { responsibility: responsibility || "unassigned", engine: state.policy?.engine ?? api.engine, api: importedApi };
  const engineConflict = state.policy ? stateEngineApiConflicts(state.policy, api) : false;
  if (api.kind === "remote" && ["store", "action", "binding", "workflow"].includes(responsibility)) emit("boundary-027");
  if (["store", "action", "workflow"].includes(responsibility) && ["definition", "lifecycle"].includes(api.kind) &&
      state.policy?.engine !== "custom" && api.engine !== state.policy?.engine) emit("state-001", detail);
  if (api.kind === "binding" && responsibility === "binding" && engineConflict) emit("state-002", detail);
  if (api.kind === "binding" && ["store", "action", "workflow"].includes(responsibility) && engineConflict &&
      !(origin.package === "react" && ["useState", "useReducer", "createContext"].includes(origin.name))) emit("state-003", detail);
  if (api.kind === "definition" && responsibility === "binding" && engineConflict) emit("state-004", detail);
  if (api.kind === "lifecycle" && state.node?.role !== "composition" &&
      (responsibility && responsibility !== "runtime" && engineConflict || !responsibility && api.engine === "xstate")) emit("state-005", detail);
}

function rule(ruleId: string): Rule {
  const definition = stateRequirementMessages[ruleId.toUpperCase() as keyof typeof stateRequirementMessages];
  return {
    meta: {
      type: "problem", schema: [],
      docs: { description: definition.summary },
      messages: { violation: ruleId.startsWith("state-")
        ? `The {{responsibility}} boundary uses the "{{engine}}" state contract, but imports {{api}}. ${definition.summary} ${definition.fix}`
        : `${definition.summary} ${definition.fix}` },
    },
    create(context) {
      const state = stateContext(context);
      if (!state?.reference) return {};
      const responsibility = state.policy?.responsibility ?? "";
      const activeRole = ["store", "action", "workflow", "binding", "runtime"].includes(responsibility) ||
        state.reference.decisionRecord.some((entry) => entry.id === "workflow-engine" && entry.active && entry.value === "xstate");
      if (!activeRole) return {};
      const imports = stateImports(context, state);
      const observation = beginRuleObservation(context, { ruleId: definition.code, executor: definition.executors[0] });
      const listeners = sharedRulePass(context, "state-engine", (dispatch) => imports.visitors((origins, node) => dispatch(origins, node)), (origins: Origin[], node: Node) => {
        const apis = origins.flatMap((origin) => stateApiDefinitions(origin, state.apis).map((api) => ({ origin, api })));
        const emitted = new Set();
        const emit = (id: string, data: Record<string, string> = {}) => {
          if (emitted.has(id)) return;
          emitted.add(id);
          if (id !== ruleId) return;
          context.report({ node, messageId: "violation", ...(id.startsWith("state-") ? { data } : {}) });
        };

        const source = state.node;
        if (source && state.policy?.module === "global-state" && responsibility === "store" && origins.some((origin) => {
          const target = origin.file ? state.nodeFor(origin.file) : null;
          return globalStateDependencyConflicts(source, target);
        })) emit("boundary-026");

        emitRuntimeConflicts(state, origins, responsibility, emit);
        for (const { origin, api } of apis) emitApiConflicts(state, responsibility, origin, api, emit);
      });
      return { ...listeners, "Program:exit": () => observation.complete() };
    },
  };
}

export const engineRules = Object.freeze(Object.fromEntries(engineIds.map((id) => [id, rule(id)])));
