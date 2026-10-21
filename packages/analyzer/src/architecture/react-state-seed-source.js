import { renderSeedImportBlock } from "#src/architecture/seed-import-order.js";

const quote = JSON.stringify;

const STATE_EXTENSION = "ui-state";
const STATE_ENGINE_DECISION = "ui-state-engine";
const SELECTOR_DECISION = "ui-state-selectors";
const STATE_DEMO_EXAMPLE = "react-ui-state";

const SELECTOR_NODE_IDS = Object.freeze({
  directory: "feature.ui-state-selectors.directory.state-selectors",
});

const DEMO_NODE_IDS = Object.freeze({
  selection: "feature.ui-state-demo.selection-panel",
  draft: "feature.ui-state-demo.draft-panel",
  composition: "feature.ui-state-demo.composition",
});

function decisionValue(reference, id) {
  return reference.decisionRecord.find((entry) => entry.id === id && entry.active)?.value;
}

function alias(sourceRoot, filename) {
  if (typeof filename !== "string" || !filename.startsWith(`${sourceRoot}/`)) {
    throw new TypeError("React UI state paths must be inside paths.source so the @/* alias covers application imports.");
  }
  return `@/${filename.slice(sourceRoot.length + 1).replace(/\.tsx?$/, ".js")}`;
}

function stateNode(reference, id, responsibility) {
  const node = reference.nodes.find((entry) => entry.nodeId === id);
  if (!node || node.module !== "ui-state" || node.stateRole !== responsibility) {
    throw new TypeError(`The native React UI-state runtime needs the resolved ${responsibility} node "${id}".`);
  }
  return node;
}

function sourceTypes(owner) {
  return `// ui-state-engine=react; ${owner} owns this UI-state contract, independent of browser effects.
export interface UiState {
  readonly selectedItemId: string | null;
  readonly draftText: string;
}

export type UiStateAction =
  | { readonly type: "item/selected"; readonly selectedItemId: string | null }
  | { readonly type: "draft/edited"; readonly draftText: string }
  | { readonly type: "state/reset" };
`;
}

function sourceModel(owner, selectorChoice, selectorsInModel, typesPath, sourceRoot) {
  const imports = renderSeedImportBlock([], [[
    alias(sourceRoot, typesPath),
    `import type { UiState, UiStateAction } from ${quote(alias(sourceRoot, typesPath))};`,
  ]]);
  const selectorComment = selectorChoice === "colocated"
    ? "// ui-state-selectors=colocated keeps pure state projections beside the reducer."
    : "// ui-state-selectors=directory keeps pure projections in the selected selector responsibility.";
  return `${imports}

// ${owner} UI-state store: initial data, actions and transitions. Keep component rendering in UI consumers.
export function createInitialUiState(): UiState {
  return { selectedItemId: null, draftText: "" };
}

export function selectItem(selectedItemId: string | null): UiStateAction {
  return { type: "item/selected", selectedItemId };
}

export function editDraft(draftText: string): UiStateAction {
  return { type: "draft/edited", draftText };
}

export function resetUiState(): UiStateAction {
  return { type: "state/reset" };
}

export function uiStateReducer(state: UiState, action: UiStateAction): UiState {
  switch (action.type) {
    case "item/selected":
      return { ...state, selectedItemId: action.selectedItemId };
    case "draft/edited":
      return { ...state, draftText: action.draftText };
    case "state/reset":
      return createInitialUiState();
  }
}
${selectorComment}
${selectorsInModel ? `
export const selectSelectedItemId = (state: UiState): string | null => state.selectedItemId;
export const selectDraftText = (state: UiState): string => state.draftText;
export const selectHasSelection = (state: UiState): boolean => state.selectedItemId !== null;
` : ""}`;
}

function sourceSelectors(owner, selectorChoice, typesPath, sourceRoot) {
  return `import type { UiState } from ${quote(alias(sourceRoot, typesPath))};

// ${owner} selectors: ui-state-selectors=${selectorChoice}; pure projections used by the consumer hook.
export const selectSelectedItemId = (state: UiState): string | null => state.selectedItemId;
export const selectDraftText = (state: UiState): string => state.draftText;
export const selectHasSelection = (state: UiState): boolean => state.selectedItemId !== null;
`;
}

function sourceContext(owner, typesPath, sourceRoot) {
  const imports = renderSeedImportBlock(
    [["react", 'import { createContext } from "react";']],
    [
      [alias(sourceRoot, typesPath), `import type { UiState, UiStateAction } from ${quote(alias(sourceRoot, typesPath))};`],
      ["react", 'import type { Dispatch } from "react";'],
    ],
  );
  return `${imports}

// ${owner} runtime context carries one provider instance's state and dispatch to its UI bindings.
interface UiStateContextValue {
  readonly state: UiState;
  readonly dispatch: Dispatch<UiStateAction>;
}

export const UiStateContext = createContext<UiStateContextValue | null>(null);
`;
}

function sourceProvider(owner, contextPath, modelPath, sourceRoot) {
  const imports = renderSeedImportBlock(
    [
      ["react", 'import { useReducer } from "react";'],
      [alias(sourceRoot, contextPath), `import { UiStateContext } from ${quote(alias(sourceRoot, contextPath))};`],
      [alias(sourceRoot, modelPath), `import { createInitialUiState, uiStateReducer } from ${quote(alias(sourceRoot, modelPath))};`],
    ],
    [["react", 'import type { ReactElement, ReactNode } from "react";']],
  );
  return `${imports}

// Mount this ${owner} provider at the feature's composition boundary. Each mount owns fresh state for that feature instance.
interface UiStateProviderProps {
  children: ReactNode;
}

export function UiStateProvider({ children }: UiStateProviderProps): ReactElement {
  const [state, dispatch] = useReducer(uiStateReducer, null, () => createInitialUiState());
  return <UiStateContext.Provider value={{ state, dispatch }}>{children}</UiStateContext.Provider>;
}
`;
}

function sourceBinding(owner, contextPath, modelPath, typesPath, selectorPath, sourceRoot) {
  const imports = renderSeedImportBlock(
    [
      ["react", 'import { useContext, useMemo } from "react";'],
      [alias(sourceRoot, contextPath), `import { UiStateContext } from ${quote(alias(sourceRoot, contextPath))};`],
      [alias(sourceRoot, modelPath), `import { editDraft, resetUiState, selectItem } from ${quote(alias(sourceRoot, modelPath))};`],
      [alias(sourceRoot, selectorPath), `import { selectDraftText, selectHasSelection, selectSelectedItemId } from ${quote(alias(sourceRoot, selectorPath))};`],
    ],
    [[alias(sourceRoot, typesPath), `import type { UiState } from ${quote(alias(sourceRoot, typesPath))};`]],
  );
  return `${imports}

// ${owner} binding hook; ui-state-binding=hooks and ui-state-access=actions expose projections and named actions.
interface UiStateActions {
  readonly selectItem: (selectedItemId: string | null) => void;
  readonly editDraft: (draftText: string) => void;
  readonly resetUiState: () => void;
}

interface UiStateView {
  readonly state: UiState;
  readonly selectedItemId: string | null;
  readonly draftText: string;
  readonly hasSelection: boolean;
  readonly actions: UiStateActions;
}

export function useUiState(): UiStateView {
  const context = useContext(UiStateContext);
  if (!context) {
    throw new Error("useUiState must be rendered inside UiStateProvider for this feature instance.");
  }
  const dispatch = context.dispatch;
  const state = context.state;
  const actions = useMemo(() => ({
    selectItem: (selectedItemId: string | null) => dispatch(selectItem(selectedItemId)),
    editDraft: (draftText: string) => dispatch(editDraft(draftText)),
    resetUiState: () => dispatch(resetUiState()),
  }), [dispatch]);
  return {
    state,
    selectedItemId: selectSelectedItemId(state),
    draftText: selectDraftText(state),
    hasSelection: selectHasSelection(state),
    actions,
  };
}
`;
}

function sourceSelectionPanel(owner, bindingPath, sourceRoot) {
  const imports = renderSeedImportBlock(
    [[alias(sourceRoot, bindingPath), `import { useUiState } from ${quote(alias(sourceRoot, bindingPath))};`]],
    [["react", 'import type { ReactElement } from "react";']],
  );
  return `${imports}

// Optional ${owner} UI consumer example; state remains owned by the feature provider and is read through its hook.
export function StateSelectionPanel(): ReactElement {
  const { selectedItemId, draftText, hasSelection, actions } = useUiState();
  return <section aria-label=${quote(`${owner} shared selection`)}>
    <h2>Shared selection</h2>
    <p role="status">{hasSelection ? "Selected: " + selectedItemId : "No item selected"}</p>
    <p>Shared draft: {draftText}</p>
    <button type="button" onClick={() => actions.selectItem("record-ada")}>Select Ada</button>
    <button type="button" onClick={() => actions.resetUiState()}>Reset shared state</button>
  </section>;
}
`;
}

function sourceDraftPanel(owner, bindingPath, sourceRoot) {
  const imports = renderSeedImportBlock(
    [[alias(sourceRoot, bindingPath), `import { useUiState } from ${quote(alias(sourceRoot, bindingPath))};`]],
    [["react", 'import type { ReactElement } from "react";']],
  );
  return `${imports}

// Optional ${owner} UI consumer example; draft edits go through the feature's named state action.
export function StateDraftPanel(): ReactElement {
  const { draftText, selectedItemId, actions } = useUiState();
  return <section aria-label=${quote(`${owner} shared draft`)}>
    <h2>Shared draft</h2>
    <p>Selected item: {selectedItemId ?? "none"}</p>
    <label>
      Draft text
      <textarea value={draftText} onChange={(event) => actions.editDraft(event.target.value)} />
    </label>
  </section>;
}
`;
}

function sourceDemoComposition(selectionPath, draftPath, sourceRoot) {
  const imports = renderSeedImportBlock(
    [
      [alias(sourceRoot, draftPath), `import { StateDraftPanel } from ${quote(alias(sourceRoot, draftPath))};`],
      [alias(sourceRoot, selectionPath), `import { StateSelectionPanel } from ${quote(alias(sourceRoot, selectionPath))};`],
    ],
    [["react", 'import type { ReactElement } from "react";']],
  );
  return `${imports}

// Optional example composition. The application composition owns provider placement separately.
export function UiStateDemo(): ReactElement {
  return <>
    <StateSelectionPanel />
    <StateDraftPanel />
  </>;
}
`;
}

/** Generate the native React implementation from resolved state roles. */
export function createReactStateSeedSource(design, references, sourceEntries) {
  const entries = new Map(sourceEntries.map((entry) => [entry.path, entry]));
  const output = [];
  const featureProviders = [];
  const examples = [];
  const sourceRoot = design.paths.source;

  const addFile = (node, filename, content, { replace = false, nodeId } = {}) => {
    const path = filename ? `${node.path}/${filename}` : node.path;
    const previous = entries.get(path);
    if (previous && !replace) throw new TypeError(`React UI-state runtime file conflicts with a selected seed file: ${path}.`);
    const entry = {
      ...(previous ?? node), path, kind: "file", technical: false, content,
      nodeId: nodeId ?? (filename ? `${node.nodeId}.react-ui-state-${filename.replaceAll(/[/.]/g, "-")}` : node.nodeId),
      contentKind: previous?.contentKind ?? "example", required: previous?.required ?? false,
      presence: previous?.presence ?? "optional", open: false, allowFiles: false,
      templateId: "seed.runtime.react-ui-state", templateVersion: 1,
      reason: previous?.reason ?? {
        code: "runtime-example",
        message: "Editable native React UI-state implementation; generated filenames and example behavior may be changed or removed.",
      },
    };
    entries.set(path, entry);
    output.push(entry);
    return path;
  };

  for (const reference of references) {
    const feature = reference.nodes.find((node) => node.role === "feature");
    if (!feature || !reference.extensionRecord.some((entry) => entry.id === STATE_EXTENSION && entry.enabled)) continue;
    if (decisionValue(reference, STATE_ENGINE_DECISION) !== "react") continue;

    const store = stateNode(reference, "feature.ui-state", "store");
    const runtime = stateNode(reference, "feature.ui-state.runtime", "runtime");
    const binding = stateNode(reference, "feature.ui-state.bindings", "binding");
    if (![store, runtime, binding].every((node) => entries.has(node.path))) {
      throw new TypeError(`The native React UI-state runtime for "${feature.owner}" needs its selected store, runtime, and binding nodes.`);
    }
    if (decisionValue(reference, "ui-state-binding") !== "hooks" || decisionValue(reference, "ui-state-access") !== "actions") {
      throw new TypeError("The native React UI-state runtime requires ui-state-binding=hooks and ui-state-access=actions.");
    }

    const definition = reference.nodes.find((node) => node.nodeId === "feature.ui-state.definition");
    const modelPath = definition?.path ?? `${store.path}/state.ts`;
    const modelNode = definition ?? store;
    const selectorChoice = decisionValue(reference, SELECTOR_DECISION) ?? "colocated";
    let selectorPath = modelPath;
    let selectorsInModel = selectorChoice === "colocated";

    if (selectorChoice === "directory") {
      const selectorNode = reference.nodes.find((node) => node.nodeId === SELECTOR_NODE_IDS.directory);
      if (!selectorNode || selectorNode.module !== "ui-state" || selectorNode.stateRole !== "selector") {
        throw new TypeError(`The React UI-state selector choice "${selectorChoice}" needs its resolved selector node.`);
      }
      const selectorFileNode = reference.nodes.find((node) => node.module === "ui-state" && node.stateRole === "selector" &&
        node.kind === "file" && node.path.startsWith(`${selectorNode.path}/`));
      if (!selectorFileNode) throw new TypeError("Directory UI-state selectors need their resolved selector file.");
      selectorPath = selectorFileNode.path;
      selectorsInModel = false;
      if (!entries.has(selectorNode.path)) {
        throw new TypeError(`The React UI-state selector choice needs selected seed node "${selectorNode.nodeId}".`);
      }
    } else if (selectorChoice !== "colocated") {
      throw new TypeError(`Unsupported React UI-state selector choice "${selectorChoice}".`);
    }

    const typesPath = addFile(store, "state.types.ts", sourceTypes(feature.owner));
    addFile(modelNode, definition ? "" : "state.ts", sourceModel(feature.owner, selectorChoice, selectorsInModel, typesPath, sourceRoot), { replace: Boolean(definition) });
    if (selectorChoice === "directory") {
      const selectorNode = reference.nodes.find((node) => node.nodeId === SELECTOR_NODE_IDS.directory);
      const selectorFileNode = reference.nodes.find((node) => node.module === "ui-state" && node.stateRole === "selector" &&
        node.kind === "file" && node.path.startsWith(`${selectorNode.path}/`));
      addFile(selectorFileNode, "", sourceSelectors(feature.owner, selectorChoice, typesPath, sourceRoot),
        { replace: true, nodeId: selectorFileNode.nodeId });
    }
    const contextPath = addFile(runtime, "ui-state-context.ts", sourceContext(feature.owner, typesPath, sourceRoot));
    const providerPath = addFile(runtime, "ui-state-provider.tsx", sourceProvider(feature.owner, contextPath, modelPath, sourceRoot));
    const bindingPath = addFile(binding, "use-ui-state.ts", sourceBinding(feature.owner, contextPath, modelPath, typesPath, selectorPath, sourceRoot));
    featureProviders.push({ owner: feature.owner, path: providerPath, exportName: "UiStateProvider", bindingPath });

    if (!design.selection.examples.some((entry) => entry.id === STATE_DEMO_EXAMPLE && entry.owner === feature.owner)) continue;
    const selectionNode = reference.nodes.find((node) => node.nodeId === DEMO_NODE_IDS.selection);
    const draftNode = reference.nodes.find((node) => node.nodeId === DEMO_NODE_IDS.draft);
    const compositionNode = reference.nodes.find((node) => node.nodeId === DEMO_NODE_IDS.composition);
    if (!selectionNode || !draftNode || !compositionNode) {
      throw new TypeError(`The "${STATE_DEMO_EXAMPLE}" example needs its two UI consumer nodes and composition node.`);
    }
    const selectionPath = addFile(selectionNode, "", sourceSelectionPanel(feature.owner, bindingPath, sourceRoot), { replace: true });
    const draftPath = addFile(draftNode, "", sourceDraftPanel(feature.owner, bindingPath, sourceRoot), { replace: true });
    const compositionPath = addFile(compositionNode, "", sourceDemoComposition(selectionPath, draftPath, sourceRoot), { replace: true });
    examples.push({ owner: feature.owner, path: compositionPath, exportName: "UiStateDemo" });
  }

  return { entries: output, featureProviders, examples };
}
