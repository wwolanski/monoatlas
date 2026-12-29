import type { ReferenceArchitecture, ResolvedLibraryIntegration } from "#src/features/architecture/index.js";
import type { SeedNode, SourceEntry, ClientDesign, RuntimeContribution, ExportedSource } from "#src/features/seed/domain/generation/generation-model.types.js";
import { renderSeedImportBlock } from "#src/features/seed/domain/generation/seed-import-order.js";
import { starterSourceMetadata } from "#src/features/seed/infrastructure/generation/seed-source-metadata.js";

const quote = JSON.stringify;
const MODULE = "global-state";
const EXTENSION = "global-state";
const NODE_IDS = Object.freeze({
  store: "repository.global-state",
  definition: "repository.global-state.definition",
  selectors: "repository.global-state.selectors",
  selectorsDefinition: "repository.global-state.selectors-definition",
  runtime: "repository.global-state.runtime",
  bindings: "repository.global-state.bindings",
});

const decision = (reference: ReferenceArchitecture, id: string) => reference.decisionRecord.find((entry) => entry.id === id && entry.active)?.value;

function alias(sourceRoot: string, filename: string) {
  if (!filename.startsWith(`${sourceRoot}/`)) throw new TypeError("Global-state runtime paths must be inside paths.source.");
  return `@/${filename.slice(sourceRoot.length + 1).replace(/\.tsx?$/, ".js")}`;
}

function addFile(entries: Map<string, SourceEntry>, output: SourceEntry[], node: SeedNode, filename: string, content: string, { replace = false } = {}) {
  const path = filename ? `${node.path}/${filename}` : node.path;
  const previous = entries.get(path);
  if (previous && !replace) throw new TypeError(`Global-state runtime file conflicts with a selected seed file: ${path}.`);
  const entry: SourceEntry = {
    ...(previous ?? node), path, kind: "file", technical: false, content,
    nodeId: previous?.nodeId ?? (filename ? `${node.nodeId}.global-state-${filename.replaceAll(/[/.]/g, "-")}` : node.nodeId),
    ...starterSourceMetadata(), open: false, allowFiles: false,
    templateId: "seed.runtime.global-state", templateVersion: 1,
  };
  entries.set(path, entry);
  output.push(entry);
  return path;
}

function stateTypes(owner: string, engine: string) {
  const contract = engine === "react"
    ? `export interface GlobalState { readonly selectedWorkspaceId: string | null; readonly sidebarCollapsed: boolean; }\n\nexport type GlobalStateAction =\n  | { readonly type: "workspace/selected"; readonly workspaceId: string | null }\n  | { readonly type: "sidebar/collapsed"; readonly collapsed: boolean }\n  | { readonly type: "state/reset" };\n`
    : `export interface GlobalStateSnapshot {\n  readonly selectedWorkspaceId: string | null;\n  readonly sidebarCollapsed: boolean;\n  readonly actions: {\n    readonly selectWorkspace: (workspaceId: string | null) => void;\n    readonly setSidebarCollapsed: (collapsed: boolean) => void;\n    readonly reset: () => void;\n  };\n}\n`;
  return `// ${owner} repository global-state contract: shared workspace selection and shell preference.\n${contract}`;
}

function reactModel(owner: string, choice: string, colocated: boolean, typesPath: string, sourceRoot: string) {
  const selectors = colocated ? `\nexport const selectWorkspaceId = (state: GlobalState): string | null => state.selectedWorkspaceId;\nexport const selectSidebarCollapsed = (state: GlobalState): boolean => state.sidebarCollapsed;\nexport const selectHasWorkspace = (state: GlobalState): boolean => state.selectedWorkspaceId !== null;\n` : "";
  return `${renderSeedImportBlock([], [[alias(sourceRoot, typesPath), `import type { GlobalState, GlobalStateAction } from ${quote(alias(sourceRoot, typesPath))};`]])}\n\n// ${owner} global-state-engine=react; ${owner} owns shared state independently of feature UI.\n// global-state-selectors=${choice}: projections stay with this model unless a selector directory is selected.\nexport const initialGlobalState: GlobalState = { selectedWorkspaceId: null, sidebarCollapsed: false };\n\nexport function reduceGlobalState(state: GlobalState, action: GlobalStateAction): GlobalState {\n  switch (action.type) {\n    case "workspace/selected": return { ...state, selectedWorkspaceId: action.workspaceId };\n    case "sidebar/collapsed": return { ...state, sidebarCollapsed: action.collapsed };\n    case "state/reset": return initialGlobalState;\n  }\n}\n${selectors}`;
}

function zustandModel(owner: string, choice: string, colocated: boolean, typesPath: string, sourceRoot: string, access: string, binding: string) {
  const actionsSelector = binding === "hooks" ? `export const selectGlobalStateActions = (state: GlobalStateSnapshot): GlobalStateSnapshot["actions"] => state.actions;\n` : "";
  const selectors = colocated ? `\nexport const selectWorkspaceId = (state: GlobalStateSnapshot): string | null => state.selectedWorkspaceId;\nexport const selectSidebarCollapsed = (state: GlobalStateSnapshot): boolean => state.sidebarCollapsed;\nexport const selectHasWorkspace = (state: GlobalStateSnapshot): boolean => state.selectedWorkspaceId !== null;\n${actionsSelector}` : "";
  return `${renderSeedImportBlock([["zustand/vanilla", 'import { createStore } from "zustand/vanilla";']], [
    ["zustand/vanilla", 'import type { StoreApi } from "zustand/vanilla";'],
    [alias(sourceRoot, typesPath), `import type { GlobalStateSnapshot } from ${quote(alias(sourceRoot, typesPath))};`],
  ])}\n\n// ${owner} global-state-engine=zustand; the provider creates one repository-scoped store instance.\n// global-state-access=${access}: actions mode exposes named writes; direct mode also exposes StoreApi.setState.\n// global-state-selectors=${choice}: projections stay with this model unless a selector directory is selected.\nexport function createGlobalState(): StoreApi<GlobalStateSnapshot> {\n  return createStore<GlobalStateSnapshot>()((set) => {\n    const actions = {\n      selectWorkspace: (workspaceId: string | null) => set({ selectedWorkspaceId: workspaceId }),\n      setSidebarCollapsed: (collapsed: boolean) => set({ sidebarCollapsed: collapsed }),\n      reset: () => set({ selectedWorkspaceId: null, sidebarCollapsed: false }),\n    };\n    return { selectedWorkspaceId: null, sidebarCollapsed: false, actions };\n  });\n}\n${selectors}`;
}

function selectorSource(typesPath: string, sourceRoot: string, engine: string, binding: string) {
  const type = "GlobalStateSnapshot";
  const actionsSelector = engine === "zustand" && binding === "hooks" ? 'export const selectGlobalStateActions = (state: GlobalStateSnapshot): GlobalStateSnapshot["actions"] => state.actions;\n' : "";
  return `${engine === "zustand" ? `import type { ${type} } from ${quote(alias(sourceRoot, typesPath))};\n\n` : `import type { GlobalState } from ${quote(alias(sourceRoot, typesPath))};\n\n`}// Pure projections for repository global state. React Context consumers still rerender with the provider.\nexport const selectWorkspaceId = (state: ${engine === "react" ? "GlobalState" : type}): string | null => state.selectedWorkspaceId;\nexport const selectSidebarCollapsed = (state: ${engine === "react" ? "GlobalState" : type}): boolean => state.sidebarCollapsed;\nexport const selectHasWorkspace = (state: ${engine === "react" ? "GlobalState" : type}): boolean => state.selectedWorkspaceId !== null;\n${actionsSelector}`;
}

function reactRuntime(owner: string, typesPath: string, sourceRoot: string) {
  return `${renderSeedImportBlock([["react", 'import { createContext } from "react";']], [
    [alias(sourceRoot, typesPath), `import type { GlobalState, GlobalStateAction } from ${quote(alias(sourceRoot, typesPath))};`],
    ["react", 'import type { Dispatch } from "react";'],
  ])}\n\n// ${owner} repository provider instance owns the shared state and reducer dispatch.\ninterface GlobalStateContextValue { readonly state: GlobalState; readonly dispatch: Dispatch<GlobalStateAction>; }\nexport const GlobalStateContext = createContext<GlobalStateContextValue | null>(null);\n`;
}

function reactProvider(owner: string, contextPath: string, modelPath: string, sourceRoot: string) {
  return `${renderSeedImportBlock([["react", 'import { useMemo, useReducer } from "react";'],
    [alias(sourceRoot, contextPath), `import { GlobalStateContext } from ${quote(alias(sourceRoot, contextPath))};`],
    [alias(sourceRoot, modelPath), `import { initialGlobalState, reduceGlobalState } from ${quote(alias(sourceRoot, modelPath))};`],
  ], [["react", 'import type { ReactElement, ReactNode } from "react";']])}\n\n// ${owner} mounts this provider once above all feature views; remounting resets repository state.\nexport function GlobalStateProvider({ children }: { children?: ReactNode }): ReactElement {\n  const [state, dispatch] = useReducer(reduceGlobalState, initialGlobalState);\n  const value = useMemo(() => ({ state, dispatch }), [state, dispatch]);\n  return <GlobalStateContext.Provider value={value}>{children}</GlobalStateContext.Provider>;\n}\n`;
}

function reactBinding(contextPath: string, selectorPath: string, sourceRoot: string) {
  return `${renderSeedImportBlock([["react", 'import { useContext } from "react";'],
    [alias(sourceRoot, contextPath), `import { GlobalStateContext } from ${quote(alias(sourceRoot, contextPath))};`],
    [alias(sourceRoot, selectorPath), `import { selectSidebarCollapsed, selectHasWorkspace, selectWorkspaceId } from ${quote(alias(sourceRoot, selectorPath))};`],
  ])}\n\n// global-state-binding=hooks; consumers subscribe through a stable repository-owned hook.\nexport function useGlobalState(): { workspaceId: string | null; sidebarCollapsed: boolean; hasWorkspace: boolean; actions: { selectWorkspace: (workspaceId: string | null) => void; setSidebarCollapsed: (collapsed: boolean) => void; reset: () => void } } {\n  const value = useContext(GlobalStateContext);\n  if (!value) throw new Error("Render this consumer inside GlobalStateProvider.");\n  const { state, dispatch } = value;\n  const actions = {\n    selectWorkspace: (workspaceId: string | null) => dispatch({ type: "workspace/selected", workspaceId }),\n    setSidebarCollapsed: (collapsed: boolean) => dispatch({ type: "sidebar/collapsed", collapsed }),\n    reset: () => dispatch({ type: "state/reset" }),\n  };\n  return { workspaceId: selectWorkspaceId(state), sidebarCollapsed: selectSidebarCollapsed(state), hasWorkspace: selectHasWorkspace(state), actions };\n}\n`;
}

function zustandRuntime(owner: string, typesPath: string, sourceRoot: string, access: string) {
  const storeType = access === "direct" ? "StoreApi<GlobalStateSnapshot>" : 'Pick<StoreApi<GlobalStateSnapshot>, "getState" | "getInitialState" | "subscribe">';
  return `${renderSeedImportBlock([["react", 'import { createContext } from "react";']], [
    ["zustand/vanilla", 'import type { StoreApi } from "zustand/vanilla";'],
    [alias(sourceRoot, typesPath), `import type { GlobalStateSnapshot } from ${quote(alias(sourceRoot, typesPath))};`],
  ])}\n\n// ${owner} repository context carries this provider instance's store.\n// global-state-access=${access}: ${access === "direct" ? "full StoreApi access" : "read-only StoreApi plus named actions"}.\nexport const GlobalStateContext = createContext<${storeType} | null>(null);\n`;
}

function zustandProvider(contextPath: string, modelPath: string, sourceRoot: string) {
  return `${renderSeedImportBlock([["react", 'import { useState } from "react";'],
    [alias(sourceRoot, contextPath), `import { GlobalStateContext } from ${quote(alias(sourceRoot, contextPath))};`],
    [alias(sourceRoot, modelPath), `import { createGlobalState } from ${quote(alias(sourceRoot, modelPath))};`],
  ], [["react", 'import type { ReactElement, ReactNode } from "react";']])}\n\n// One repository store instance per mounted app provider; no module-level singleton.\nexport function GlobalStateProvider({ children }: { children?: ReactNode }): ReactElement {\n  const [store] = useState(createGlobalState);\n  return <GlobalStateContext.Provider value={store}>{children}</GlobalStateContext.Provider>;\n}\n`;
}

function zustandBinding(contextPath: string, selectorPath: string, typesPath: string, sourceRoot: string, access: string) {
  const api = access === "direct" ? "StoreApi<GlobalStateSnapshot>" : 'Pick<StoreApi<GlobalStateSnapshot>, "getState" | "getInitialState" | "subscribe">';
  return `${renderSeedImportBlock([["react", 'import { useContext } from "react";'], ["zustand", 'import { useStore } from "zustand";'],
    [alias(sourceRoot, contextPath), `import { GlobalStateContext } from ${quote(alias(sourceRoot, contextPath))};`],
    [alias(sourceRoot, selectorPath), `import { selectGlobalStateActions, selectSidebarCollapsed, selectHasWorkspace, selectWorkspaceId } from ${quote(alias(sourceRoot, selectorPath))};`],
  ], [["zustand/vanilla", 'import type { StoreApi } from "zustand/vanilla";'],
    [alias(sourceRoot, typesPath), `import type { GlobalStateSnapshot } from ${quote(alias(sourceRoot, typesPath))};`]])}\n\n// global-state-binding=hooks; subscribe to scalar values and the stable named action object.\nfunction useGlobalStateStore(): ${api} {\n  const store = useContext(GlobalStateContext);\n  if (!store) throw new Error("Render this consumer inside GlobalStateProvider.");\n  return store;\n}\nexport function useGlobalState(): { workspaceId: string | null; sidebarCollapsed: boolean; hasWorkspace: boolean; actions: GlobalStateSnapshot["actions"] } {\n  const store = useGlobalStateStore();\n  const workspaceId = useStore(store, selectWorkspaceId);\n  const sidebarCollapsed = useStore(store, selectSidebarCollapsed);\n  const hasWorkspace = useStore(store, selectHasWorkspace);\n  const actions = useStore(store, selectGlobalStateActions);\n  return { workspaceId, sidebarCollapsed, hasWorkspace, actions };\n}\n`;
}

function globalStatePanel(bindingPath: string | null, contextPath: string, selectorPath: string, sourceRoot: string, engine: string, binding: string) {
  const imports = engine === "zustand" && binding === "direct"
    ? [["react", 'import { useContext } from "react";'], ["zustand", 'import { useStore } from "zustand";'],
      [alias(sourceRoot, contextPath), `import { GlobalStateContext } from ${quote(alias(sourceRoot, contextPath))};`],
      [alias(sourceRoot, selectorPath), `import { selectSidebarCollapsed, selectHasWorkspace, selectWorkspaceId } from ${quote(alias(sourceRoot, selectorPath))};`]]
    : [[alias(sourceRoot, bindingPath!), `import { useGlobalState } from ${quote(alias(sourceRoot, bindingPath!))};`]];
  const types = [["react", 'import type { ReactElement } from "react";']];
  const state = engine === "zustand" && binding === "direct"
    ? `  const store = useContext(GlobalStateContext);
  if (!store) throw new Error("Render this route inside GlobalStateProvider.");
  const workspaceId = useStore(store, selectWorkspaceId);
  const sidebarCollapsed = useStore(store, selectSidebarCollapsed);
  const hasWorkspace = useStore(store, selectHasWorkspace);
`
    : `  const { workspaceId, sidebarCollapsed, hasWorkspace, actions } = useGlobalState();`;
  const setWorkspace = engine === "zustand" && binding === "direct"
    ? `store.getState().actions.selectWorkspace("workspace-main")`
    : `actions.selectWorkspace("workspace-main")`;
  const setSidebar = engine === "zustand" && binding === "direct"
    ? `store.getState().actions.setSidebarCollapsed(!sidebarCollapsed)`
    : `actions.setSidebarCollapsed(!sidebarCollapsed)`;
  const reset = engine === "zustand" && binding === "direct" ? `store.getState().actions.reset()` : `actions.reset()`;
  return `${renderSeedImportBlock(imports, types)}

// global-state-binding=${binding}; app route example keeps repository state above all feature views.
export function GlobalStatePanel(): ReactElement {
${state}
  return <section aria-label="Shared workspace state">
    <h2>Shared workspace</h2>
    <p role="status">{hasWorkspace ? "Selected: " + workspaceId : "No workspace selected"}</p>
    <p>{sidebarCollapsed ? "Compact sidebar is on" : "Compact sidebar is off"}</p>
    <button type="button" onClick={() => ${setWorkspace}}>Select workspace</button>
    <button type="button" onClick={() => ${setSidebar}}>Toggle compact sidebar</button>
    <button type="button" onClick={() => ${reset}}>Reset shared state</button>
  </section>;
}

export function GlobalStateWorkspaceStatus(): ReactElement {
${engine === "zustand" && binding === "direct" ? `  const store = useContext(GlobalStateContext);
  if (!store) throw new Error("Render this route inside GlobalStateProvider.");
  const workspaceId = useStore(store, selectWorkspaceId);
  const hasWorkspace = useStore(store, selectHasWorkspace);` : `  const { workspaceId, hasWorkspace } = useGlobalState();`}
  return <p aria-label="Workspace status">{hasWorkspace ? "Selected: " + workspaceId : "No workspace selected"}</p>;
}

`;
}

/** Generate one repository-scoped state provider regardless of feature count. */
export function createGlobalStateSeedSource(
  design: ClientDesign, references: readonly ReferenceArchitecture[], sourceEntries: readonly SourceEntry[],
  integrations: readonly ResolvedLibraryIntegration[] = [],
): RuntimeContribution & { entries: SourceEntry[]; providers: ExportedSource[] } {
  const integration = integrations[0];
  if (integrations.some((entry) => entry.owner !== "repository" || entry.id !== "zustand-global-state")) {
    throw new TypeError("Global-state runtime expects one repository-owned engine integration.");
  }
  const reference = references[0];
  if (!reference?.extensionRecord.some((entry) => entry.id === EXTENSION && entry.enabled)) {
    return { entries: [], providers: [], entrypoints: [] };
  }
  const engineChoice = decision(reference, "global-state-engine") ?? "react";
  if (engineChoice === "custom") {
    if (integration) throw new TypeError("The custom global-state engine does not use a runtime integration.");
    return { entries: [], providers: [], entrypoints: [] };
  }
  const engine = integration ? "zustand" : engineChoice;
  if (engineChoice !== engine) throw new TypeError(`Global-state integration "${integration.id}" does not match global-state-engine=${engineChoice}.`);
  if (engine === "zustand" && !integration) throw new TypeError("The Zustand global-state engine needs its zustand-global-state runtime integration.");
  if (engine !== "react" && engine !== "zustand") throw new TypeError(`Unsupported global-state engine "${engine}".`);
  const binding = decision(reference, "global-state-binding") ?? "hooks";
  const access = decision(reference, "global-state-access") ?? "actions";
  const selectorChoice = decision(reference, "global-state-selectors") ?? "colocated";
  if (engine === "react" && (binding !== "hooks" || access !== "actions")) {
    throw new TypeError("The React global-state runtime requires global-state-binding=hooks and global-state-access=actions.");
  }
  const entries = new Map(sourceEntries.map((entry) => [entry.path, entry]));
  const output: SourceEntry[] = [];
  const definition = reference.nodes.find((entry) => entry.nodeId === NODE_IDS.definition);
  const selectorFile = selectorChoice === "directory"
    ? reference.nodes.find((entry) => entry.nodeId === NODE_IDS.selectorsDefinition) : null;
  const requiredStarterIds = [NODE_IDS.store, NODE_IDS.runtime, ...(binding === "hooks" ? [NODE_IDS.bindings] : [])];
  const missingRequiredStarter = [...requiredStarterIds.map((id) => reference.nodes.find((entry) => entry.nodeId === id)),
    definition, selectorFile].some((entry) => entry?.kind === "file" && !entries.has(entry.path));
  if (missingRequiredStarter) return { entries: [], providers: [], entrypoints: [] };
  const node = (id: string, role: string) => {
    const result = reference.nodes.find((entry) => entry.nodeId === id);
    if (!result || result.module !== MODULE || result.stateRole !== role) throw new TypeError(`Global-state runtime needs resolved ${role} node "${id}".`);
    if (result.kind === "file" && !entries.has(result.path)) throw new TypeError(`Global-state runtime needs selected seed node "${id}".`);
    return result;
  };
  const store = node(NODE_IDS.store, "store");
  const runtime = node(NODE_IDS.runtime, "runtime");
  const bindings = binding === "hooks" ? node(NODE_IDS.bindings, "binding") : null;
  const modelPath = definition?.path ?? `${store.path}/state.ts`;
  const modelNode = definition ?? store;
  const typesPath = addFile(entries, output, store, "state.types.ts", stateTypes("repository", engine));
  const modelContent = engine === "react"
    ? reactModel("repository", selectorChoice, selectorChoice === "colocated", typesPath, design.paths.source)
    : zustandModel("repository", selectorChoice, selectorChoice === "colocated", typesPath, design.paths.source, access, binding);
  addFile(entries, output, modelNode, definition ? "" : "state.ts", modelContent, { replace: Boolean(definition) });
  let selectorPath = modelPath;
  if (selectorChoice === "directory") {
    node(NODE_IDS.selectors, "selector");
    if (!selectorFile || selectorFile.module !== MODULE || selectorFile.stateRole !== "selector" || !entries.has(selectorFile.path)) {
      throw new TypeError("Global-state selector directory needs its resolved selectors definition node.");
    }
    selectorPath = addFile(entries, output, selectorFile, "", selectorSource(typesPath, design.paths.source, engine, binding), { replace: true });
  } else if (selectorChoice !== "colocated") throw new TypeError(`Unsupported global-state selector choice "${selectorChoice}".`);
  const contextPath = addFile(entries, output, runtime, "global-state-context.ts", engine === "react"
    ? reactRuntime("repository", typesPath, design.paths.source)
    : zustandRuntime("repository", typesPath, design.paths.source, access));
  const providerPath = addFile(entries, output, runtime, "global-state-provider.tsx", engine === "react"
    ? reactProvider("repository", contextPath, modelPath, design.paths.source)
    : zustandProvider(contextPath, modelPath, design.paths.source));
  let bindingPath = null;
  if (binding === "hooks") {
    bindingPath = addFile(entries, output, bindings!, "use-global-state.ts", engine === "react"
      ? reactBinding(contextPath, selectorPath, design.paths.source)
      : zustandBinding(contextPath, selectorPath, typesPath, design.paths.source, access));
  }
  const app = reference.nodes.find((entry) => entry.nodeId === "repository.app");
  if (!app || !entries.has(app.path)) throw new TypeError("Global-state runtime needs the selected application composition node.");
  const panelPath = addFile(entries, output, app, "global-state-panel.tsx",
    globalStatePanel(bindingPath, contextPath, selectorPath, design.paths.source, engine, binding));
  return { entries: output, providers: [{ path: providerPath, exportName: "GlobalStateProvider" }],
    repositoryExamples: [
      { path: panelPath, exportName: "GlobalStatePanel" },
      { path: panelPath, exportName: "GlobalStateWorkspaceStatus" },
    ], tooling: {
    readme: "Repository global state is created once by GlobalStateProvider above all feature views. It stores a selected workspace and sidebar preference; remounting the provider resets both values.",
  } };
}
