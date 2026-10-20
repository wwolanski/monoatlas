import { renderSeedImportBlock } from "#src/architecture/seed-import-order.js";

const quote = JSON.stringify;
const imported = (path, names, type = false) => [path, `import ${type ? "type " : ""}{ ${names} } from ${quote(path)};`];

function consumerStoreType(spec) {
  const store = `StoreApi<${spec.name}State>`;
  return spec.writes === "direct" ? store : `Pick<${store}, "getState" | "getInitialState" | "subscribe">`;
}

export function zustandTypesSource(spec) {
  return `interface ${spec.name}Actions {
  readonly ${spec.action}: (${spec.field}: ${spec.type}) => void;
  readonly reset: () => void;
}

export interface ${spec.name}State {
  readonly ${spec.field}: ${spec.type};
  readonly actions: ${spec.name}Actions;
}
`;
}

function selectorDeclarations(spec) {
  return `export const ${spec.selector} = (state: ${spec.name}State): ${spec.type} => state.${spec.field};
export const select${spec.name}Actions = (state: ${spec.name}State): ${spec.name}State["actions"] => state.actions;
`;
}

export function zustandModelSource(spec, typesPath, colocated) {
  return `${renderSeedImportBlock([imported("zustand/vanilla", "createStore")], [
    imported("zustand/vanilla", "StoreApi", true), imported(typesPath, `${spec.name}State`, true),
  ])}

// Each owner creates its own store. Reset restores data while preserving action identities.
export function create${spec.name}State(): StoreApi<${spec.name}State> {
  return createStore<${spec.name}State>()((set) => ({
    ${spec.field}: ${spec.initial},
    actions: {
      ${spec.action}: (${spec.field}) => set({ ${spec.field} }),
      reset: () => set({ ${spec.field}: ${spec.initial} }),
    },
  }));
}
${colocated ? `\n${selectorDeclarations(spec)}` : ""}`;
}

export function zustandSelectorsSource(spec, typesPath) {
  return `import type { ${spec.name}State } from ${quote(typesPath)};

${selectorDeclarations(spec)}`;
}

export function zustandContextSource(spec, typesPath) {
  return `${renderSeedImportBlock([imported("react", "createContext")], [
    imported("zustand/vanilla", "StoreApi", true), imported(typesPath, `${spec.name}State`, true),
  ])}

export const ${spec.name}StateContext = createContext<${consumerStoreType(spec)} | null>(null);
`;
}

export function zustandProviderSource(spec, contextPath, modelPath) {
  return `${renderSeedImportBlock([
    imported("react", "useState"), imported(contextPath, `${spec.name}StateContext`),
    imported(modelPath, `create${spec.name}State`),
  ], [imported("react", "ReactElement, ReactNode", true)])}

interface ${spec.name}StateProviderProps {
  children?: ReactNode;
}

export function ${spec.name}StateProvider({ children }: ${spec.name}StateProviderProps): ReactElement {
  const [store] = useState(create${spec.name}State);
  return <${spec.name}StateContext.Provider value={store}>{children}</${spec.name}StateContext.Provider>;
}
`;
}

export function zustandBindingSource(spec, contextPath, selectorPath, typesPath) {
  return `${renderSeedImportBlock([
    imported("react", "useContext"), imported("zustand", "useStore"),
    imported(contextPath, `${spec.name}StateContext`),
    imported(selectorPath, `${spec.selector}, select${spec.name}Actions`),
  ], [imported("zustand/vanilla", "StoreApi", true), imported(typesPath, `${spec.name}State`, true)])}

function use${spec.name}Store(): ${consumerStoreType(spec)} {
  const store = useContext(${spec.name}StateContext);
  if (!store) throw new Error("Render this consumer inside ${spec.name}StateProvider for its feature instance.");
  return store;
}

export function ${spec.hook}(): ${spec.type} {
  return useStore(use${spec.name}Store(), ${spec.selector});
}

export function use${spec.name}Actions(): ${spec.name}State["actions"] {
  return useStore(use${spec.name}Store(), select${spec.name}Actions);
}
`;
}

export function zustandPanelSource(spec, owner, { bindingPath, contextPath, selectorPath }) {
  const values = bindingPath
    ? [imported(bindingPath, `${spec.hook}, use${spec.name}Actions`)]
    : [imported("react", "useContext"), imported("zustand", "useStore"),
      imported(contextPath, `${spec.name}StateContext`), imported(selectorPath, `${spec.selector}, select${spec.name}Actions`)];
  const state = bindingPath
    ? `const value = ${spec.hook}();\n  const actions = use${spec.name}Actions();`
    : `const store = useContext(${spec.name}StateContext);
  if (!store) throw new Error("Render this consumer inside ${spec.name}StateProvider for its feature instance.");
  const value = useStore(store, ${spec.selector});
  const actions = useStore(store, select${spec.name}Actions);`;
  const content = spec.name === "Ui"
    ? `<label>Draft text<textarea value={value} onChange={(event) => actions.editDraft(event.target.value)} /></label>
    <p role="status">{value || "Empty draft"}</p>
    <button type="button" onClick={() => actions.reset()}>Reset draft</button>`
    : `<p role="status">{value ? "Selected: " + value : "No item selected"}</p>
    <button type="button" onClick={() => actions.selectItem("record-ada")}>Select Ada</button>
    <button type="button" onClick={() => actions.reset()}>Reset selection</button>`;
  return `${renderSeedImportBlock(values, [imported("react", "ReactElement", true)])}

export function ${spec.name}StatePanel(): ReactElement {
  ${state}
  return <section aria-label=${quote(`${owner} ${spec.name === "Ui" ? "shared draft" : "application selection"}`)}>
    <h2>${spec.name === "Ui" ? "Shared draft" : "Application selection"}</h2>
    ${content}
  </section>;
}
`;
}
