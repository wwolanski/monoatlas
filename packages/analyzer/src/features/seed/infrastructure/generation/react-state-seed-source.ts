import type { ReferenceArchitecture } from "#src/features/architecture/index.js";
import type { Example, SeedNode, SourceEntry, ClientDesign, RuntimeContribution, ScopedSource } from "#src/features/seed/domain/generation/generation-model.types.js";
import { renderSeedImportBlock } from "#src/features/seed/domain/generation/seed-import-order.js";
import { exampleFilePath, exampleNodeId, exampleSourceMetadata, starterSourceMetadata } from "#src/features/seed/infrastructure/generation/seed-source-metadata.js";

const quote = JSON.stringify;

const STATE_EXTENSION = "ui-state";
const STATE_ENGINE_DECISION = "ui-state-engine";
const SELECTOR_DECISION = "ui-state-selectors";
const STATE_DEMO_EXAMPLE = "product-filters";

const SELECTOR_NODE_IDS = Object.freeze({
  directory: "feature.ui-state-selectors.directory.state-selectors",
});
const ACTION_DECISION = "ui-state-actions";
const ACTION_DIRECTORY_NODE_ID = "feature.ui-state-actions.directory.state-actions";
const ACTION_FILE_NODE_ID = "feature.ui-actions-directory";

const DEMO_NODE_IDS = Object.freeze({
  selection: "feature.ui-state-demo.selection-panel",
  draft: "feature.ui-state-demo.draft-panel",
  composition: "feature.ui-state-demo.composition",
});

function productFiltersSource(source: string) {
  const names = {
    UiState: "ProductFiltersState", UiStateAction: "ProductFiltersAction",
    UiStateContext: "ProductFiltersContext", UiStateContextValue: "ProductFiltersContextValue",
    UiStateProvider: "ProductFiltersProvider", UiStateProviderProps: "ProductFiltersProviderProps",
    UiStateActions: "ProductFiltersActions", UiStateView: "ProductFiltersView",
    useUiState: "useProductFilters", createInitialUiState: "createInitialProductFilters",
    uiStateReducer: "productFiltersReducer", resetUiState: "resetProductFilters",
    selectedItemId: "categoryId", draftText: "searchPhrase", selectItem: "selectCategory",
    editDraft: "editSearchPhrase", selectSelectedItemId: "selectCategoryId", selectDraftText: "selectSearchPhrase",
    selectHasSelection: "selectHasCategory", hasSelection: "hasCategory",
    StateSelectionPanel: "ProductList", StateDraftPanel: "ProductSearch",
  };
  return source.replace(/\b\w+\b/g, (name) => Object.hasOwn(names, name) ? names[name as keyof typeof names] : name)
    .replaceAll("item/selected", "category/selected").replaceAll("draft/edited", "search/edited");
}

function decisionValue(reference: ReferenceArchitecture, id: string) {
  return reference.decisionRecord.find((entry) => entry.id === id && entry.active)?.value;
}

function alias(sourceRoot: string, filename: string) {
  if (typeof filename !== "string" || !filename.startsWith(`${sourceRoot}/`)) {
    throw new TypeError("React UI state paths must be inside paths.source so the @/* alias covers application imports.");
  }
  return `@/${filename.slice(sourceRoot.length + 1).replace(/\.tsx?$/, ".js")}`;
}

function stateNode(reference: ReferenceArchitecture, id: string, responsibility: string) {
  const node = reference.nodes.find((entry) => entry.nodeId === id);
  if (!node || node.module !== "ui-state" || node.stateRole !== responsibility) {
    throw new TypeError(`The native React UI-state runtime needs the resolved ${responsibility} node "${id}".`);
  }
  return node;
}

function sourceTypes(owner: string) {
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

function sourceModel(owner: string, selectorChoice: string, selectorsInModel: boolean, typesPath: string, sourceRoot: string, actionsPath: string | null = null) {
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

${actionsPath ? "" : `export function selectItem(selectedItemId: string | null): UiStateAction {
  return { type: "item/selected", selectedItemId };
}

export function editDraft(draftText: string): UiStateAction {
  return { type: "draft/edited", draftText };
}

export function resetUiState(): UiStateAction {
  return { type: "state/reset" };
}`}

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

function sourceSelectors(owner: string, selectorChoice: string, typesPath: string, sourceRoot: string) {
  return `import type { UiState } from ${quote(alias(sourceRoot, typesPath))};

// ${owner} selectors: ui-state-selectors=${selectorChoice}; pure projections used by the consumer hook.
export const selectSelectedItemId = (state: UiState): string | null => state.selectedItemId;
export const selectDraftText = (state: UiState): string => state.draftText;
export const selectHasSelection = (state: UiState): boolean => state.selectedItemId !== null;
`;
}

function sourceActions(sourceRoot: string, typesPath: string, owner: string) {
  return `import type { UiStateAction } from ${quote(alias(sourceRoot, typesPath))};

// ${owner} named UI-state actions create typed inputs for the reducer.
export function selectItem(selectedItemId: string | null): UiStateAction {
  return { type: "item/selected", selectedItemId };
}

export function editDraft(draftText: string): UiStateAction {
  return { type: "draft/edited", draftText };
}

export function resetUiState(): UiStateAction {
  return { type: "state/reset" };
}
`;
}

function sourceContext(owner: string, typesPath: string, sourceRoot: string) {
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

function sourceProvider(owner: string, contextPath: string, modelPath: string, sourceRoot: string) {
  const imports = renderSeedImportBlock(
    [
      ["react", 'import { useMemo, useReducer } from "react";'],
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
  const value = useMemo(() => ({ state, dispatch }), [state, dispatch]);
  return <UiStateContext.Provider value={value}>{children}</UiStateContext.Provider>;
}
`;
}

function sourceBinding(
  owner: string, contextPath: string, modelPath: string, typesPath: string, selectorPath: string, sourceRoot: string,
  actionsPath: string = modelPath,
) {
  const imports = renderSeedImportBlock(
    [
      ["react", 'import { useContext, useMemo } from "react";'],
      [alias(sourceRoot, contextPath), `import { UiStateContext } from ${quote(alias(sourceRoot, contextPath))};`],
      [alias(sourceRoot, actionsPath), `import { editDraft, resetUiState, selectItem } from ${quote(alias(sourceRoot, actionsPath))};`],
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

function sourceSelectionPanel(owner: string, bindingPath: string, sourceRoot: string) {
  const imports = renderSeedImportBlock(
    [[alias(sourceRoot, bindingPath), `import { useUiState } from ${quote(alias(sourceRoot, bindingPath))};`]],
    [["react", 'import type { ReactElement } from "react";']],
  );
  return `${imports}

// Selected ${owner} product-filter example; state remains owned by the feature provider and is read through its hook.
export function StateSelectionPanel(): ReactElement {
  const { selectedItemId, draftText, hasSelection, actions } = useUiState();
  const products = [
    { id: "desk-lamp", name: "Desk lamp", category: "lighting" },
    { id: "floor-lamp", name: "Floor lamp", category: "lighting" },
    { id: "office-chair", name: "Office chair", category: "seating" },
  ];
  const visibleProducts = products.filter((product) =>
    (!selectedItemId || product.category === selectedItemId) &&
    product.name.toLowerCase().includes(draftText.trim().toLowerCase()));
  return <section aria-label=${quote(`${owner} product filters`)}>
    <h2>Product catalog</h2>
    <p role="status">{hasSelection ? "Showing: " + selectedItemId : "All categories"}</p>
    <p>Search: {draftText || "Any product"}</p>
    <button type="button" onClick={() => actions.selectItem("lighting")}>Lighting</button>
    <button type="button" onClick={() => actions.selectItem("seating")}>Seating</button>
    <button type="button" onClick={() => actions.resetUiState()}>Clear filters</button>
    <ul>{visibleProducts.map((product) => <li key={product.id}>{product.name}</li>)}</ul>
    {visibleProducts.length === 0 && <p role="status">No products match these filters.</p>}
  </section>;
}
`;
}

function sourceDraftPanel(owner: string, bindingPath: string, sourceRoot: string) {
  const imports = renderSeedImportBlock(
    [[alias(sourceRoot, bindingPath), `import { useUiState } from ${quote(alias(sourceRoot, bindingPath))};`]],
    [["react", 'import type { ReactElement } from "react";']],
  );
  return `${imports}

// Selected ${owner} product-search example; search edits go through the feature's named state action.
export function StateDraftPanel(): ReactElement {
  const { draftText, selectedItemId, actions } = useUiState();
  return <section aria-label=${quote(`${owner} product search`)}>
    <h2>Search products</h2>
    <p>Category: {selectedItemId ?? "all"}</p>
    <label>
      Search phrase
      <textarea value={draftText} onChange={(event) => actions.editDraft(event.target.value)} />
    </label>
  </section>;
}
`;
}

function sourceDemoComposition(selectionPath: string, draftPath: string, sourceRoot: string) {
  const imports = renderSeedImportBlock(
    [
      [alias(sourceRoot, draftPath), `import { StateDraftPanel } from ${quote(alias(sourceRoot, draftPath))};`],
      [alias(sourceRoot, selectionPath), `import { StateSelectionPanel } from ${quote(alias(sourceRoot, selectionPath))};`],
    ],
    [["react", 'import type { ReactElement } from "react";']],
  );
  return `${imports}

// Selected product-filter composition. The application composition owns provider placement separately.
export function ProductFilters(): ReactElement {
  return <>
    <StateSelectionPanel />
    <StateDraftPanel />
  </>;
}
`;
}

/** Generate the native React implementation from resolved state roles. */
export function createReactStateSeedSource(
  design: ClientDesign, references: readonly ReferenceArchitecture[], sourceEntries: readonly SourceEntry[],
  { startersEnabled = design.selection.starters !== false } = {},
): RuntimeContribution & { entries: SourceEntry[]; featureProviders: ScopedSource[]; examples: ScopedSource[] } {
  const entries = new Map(sourceEntries.map((entry) => [entry.path, entry]));
  const output: SourceEntry[] = [];
  const featureProviders = [];
  const examples = [];
  const sourceRoot = design.paths.source;

  const addFile = (node: SeedNode, filename: string, content: string, { replace = false, example = null }: { replace?: boolean; example?: Example | null } = {}) => {
    const path = example ? exampleFilePath(node, filename) : filename ? `${node.path}/${filename}` : node.path;
    const previous = entries.get(path);
    if (previous && !replace) throw new TypeError(`React UI-state runtime file conflicts with a selected seed file: ${path}.`);
    const artifact = filename || node.path.slice(node.path.lastIndexOf("/") + 1);
    const entry: SourceEntry = {
      ...(previous ?? node), path, kind: "file", technical: false,
      content: example ? productFiltersSource(content) : content,
      nodeId: previous?.nodeId ?? (example ? exampleNodeId(node.nodeId, example.id, artifact) :
        filename ? `${node.nodeId}.react-ui-state-${filename.replaceAll(/[/.]/g, "-")}` : node.nodeId),
      ...(example ? exampleSourceMetadata(example, example.owner) : starterSourceMetadata()),
      open: false, allowFiles: false,
      templateId: "seed.runtime.react-ui-state", templateVersion: 1,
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
    const definition = reference.nodes.find((node) => node.nodeId === "feature.ui-state.definition");
    const selectedExample = design.selection.examples.find((entry) => entry.id === STATE_DEMO_EXAMPLE && entry.owner === feature.owner);
    if (!selectedExample && (!startersEnabled || ![store, runtime, binding].every((node) => node.kind !== "file" || entries.has(node.path)))) continue;
    if (!selectedExample && (!definition || !entries.has(definition.path))) continue;
    if (decisionValue(reference, "ui-state-binding") !== "hooks" || decisionValue(reference, "ui-state-access") !== "actions") {
      throw new TypeError("The native React UI-state runtime requires ui-state-binding=hooks and ui-state-access=actions.");
    }

    const modelNode = definition ?? store;
    const actionLayout = decisionValue(reference, ACTION_DECISION) ?? "colocated";
    let actionsNode = null;
    if (actionLayout === "directory") {
      const directory = reference.nodes.find((node) => node.nodeId === ACTION_DIRECTORY_NODE_ID && node.module === "ui-state" && node.stateRole === "action");
      actionsNode = reference.nodes.find((node) => node.nodeId === ACTION_FILE_NODE_ID && node.module === "ui-state" && node.stateRole === "action" && node.path.startsWith(`${directory?.path}/`));
      if (!directory || !actionsNode) throw new TypeError("Directory UI-state actions need their resolved actions file.");
      if (!selectedExample && !entries.has(actionsNode.path)) continue;
    } else if (actionLayout !== "colocated") throw new TypeError(`Unsupported React UI-state actions choice "${actionLayout}".`);
    const selectorChoice = decisionValue(reference, SELECTOR_DECISION) ?? "colocated";
    let selectorPath = null;
    let selectorsInModel = selectorChoice === "colocated";

    if (selectorChoice === "directory") {
      const selectorNode = reference.nodes.find((node) => node.nodeId === SELECTOR_NODE_IDS.directory);
      if (!selectorNode || selectorNode.module !== "ui-state" || selectorNode.stateRole !== "selector") {
        throw new TypeError(`The React UI-state selector choice "${selectorChoice}" needs its resolved selector node.`);
      }
      const selectorFileNode = reference.nodes.find((node) => node.module === "ui-state" && node.stateRole === "selector" &&
        node.kind === "file" && node.path.startsWith(`${selectorNode.path}/`));
      if (!selectorFileNode) throw new TypeError("Directory UI-state selectors need their resolved selector file.");
      if (!selectedExample && !entries.has(selectorFileNode.path)) continue;
      selectorPath = selectedExample ? exampleFilePath(selectorFileNode, "product-filter-selectors.ts") : selectorFileNode.path;
      selectorsInModel = false;
    } else if (selectorChoice !== "colocated") {
      throw new TypeError(`Unsupported React UI-state selector choice "${selectorChoice}".`);
    }

    const typesPath = addFile(store, selectedExample ? "product-filters.types.ts" : "state.types.ts", sourceTypes(feature.owner), { example: selectedExample });
    const actionsPath = actionsNode ? addFile(actionsNode, selectedExample ? "product-filters-actions.ts" : "", sourceActions(sourceRoot, typesPath, feature.owner), { replace: true, example: selectedExample }) : null;
    const modelPath = addFile(modelNode, selectedExample ? "product-filters.ts" : definition ? "" : "state.ts",
      sourceModel(feature.owner, selectorChoice, selectorsInModel, typesPath, sourceRoot, actionsPath),
      { replace: Boolean(definition), example: selectedExample });
    if (selectorChoice === "directory") {
      const selectorNode = reference.nodes.find((node) => node.nodeId === SELECTOR_NODE_IDS.directory);
      const selectorFileNode = reference.nodes.find((node) => node.module === "ui-state" && node.stateRole === "selector" &&
        node.kind === "file" && node.path.startsWith(`${selectorNode!.path}/`));
      addFile(selectorFileNode!, selectedExample ? "product-filter-selectors.ts" : "", sourceSelectors(feature.owner, selectorChoice, typesPath, sourceRoot),
        { replace: true, example: selectedExample });
    }
    const contextPath = addFile(runtime, selectedExample ? "product-filters-context.ts" : "ui-state-context.ts", sourceContext(feature.owner, typesPath, sourceRoot), { example: selectedExample });
    const providerPath = addFile(runtime, selectedExample ? "product-filters-provider.tsx" : "ui-state-provider.tsx", sourceProvider(feature.owner, contextPath, modelPath, sourceRoot), { example: selectedExample });
    const bindingPath = addFile(binding, selectedExample ? "use-product-filters.ts" : "use-ui-state.ts", sourceBinding(feature.owner, contextPath, modelPath, typesPath,
      selectorPath ?? modelPath, sourceRoot, actionsPath ?? modelPath), { example: selectedExample });
    featureProviders.push({ owner: feature.owner, path: providerPath, exportName: selectedExample ? "ProductFiltersProvider" : "UiStateProvider", bindingPath });

    if (!selectedExample) continue;
    const selectionNode = reference.nodes.find((node) => node.nodeId === DEMO_NODE_IDS.selection);
    const draftNode = reference.nodes.find((node) => node.nodeId === DEMO_NODE_IDS.draft);
    const compositionNode = reference.nodes.find((node) => node.nodeId === DEMO_NODE_IDS.composition);
    if (!selectionNode || !draftNode || !compositionNode) {
      throw new TypeError(`The "${STATE_DEMO_EXAMPLE}" example needs its two UI consumer nodes and composition node.`);
    }
    const selectionPath = addFile(selectionNode, "", sourceSelectionPanel(feature.owner, bindingPath, sourceRoot), { replace: true, example: selectedExample });
    const draftPath = addFile(draftNode, "", sourceDraftPanel(feature.owner, bindingPath, sourceRoot), { replace: true, example: selectedExample });
    const compositionPath = addFile(compositionNode, "", sourceDemoComposition(selectionPath, draftPath, sourceRoot), { replace: true, example: selectedExample });
    examples.push({ owner: feature.owner, path: compositionPath, exportName: "ProductFilters" });
  }

  return { entries: output, featureProviders, examples };
}
