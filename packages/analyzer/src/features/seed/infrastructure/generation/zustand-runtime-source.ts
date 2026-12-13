import { renderSeedImportBlock } from "#src/features/seed/infrastructure/generation/seed-import-order.js";

interface StoreSpec {
  prefix: string;
  engine: string;
  name: string;
  field: string;
  type: string;
  initial: string;
  action: string;
  selector: string;
  hook: string;
  module: string;
  owner: string;
  writes: string;
  bindingMode: string;
  selectorLayout?: string;
  typeImports?: string[];
  consumerType?: string;
  extraTypes?: string;
}

const quote = JSON.stringify;
const imported = (path: string, names: string, type = false) => [path, `import ${type ? "type " : ""}{ ${names} } from ${quote(path)};`];

function consumerStoreType(spec: StoreSpec) {
  const store = `StoreApi<${spec.name}State>`;
  return spec.writes === "direct" ? store : `Pick<${store}, "getState" | "getInitialState" | "subscribe">`;
}

export function zustandTypesSource(spec: StoreSpec): string {
  return `// ${spec.owner} ${spec.module} contract: state values plus the declared actions consumers use in actions mode.
${spec.extraTypes ?? ""}
interface ${spec.name}Actions {
  readonly ${spec.action}: (${spec.field}: ${spec.type}) => void;
  readonly reset: () => void;
}

export interface ${spec.name}State {
  readonly ${spec.field}: ${spec.type};
  readonly actions: ${spec.name}Actions;
}
`;
}

function selectorDeclarations(spec: StoreSpec) {
  return `export const ${spec.selector} = (state: ${spec.name}State): ${spec.consumerType ?? spec.type} => state.${spec.field};
export const select${spec.name}Actions = (state: ${spec.name}State): ${spec.name}State["actions"] => state.actions;
`;
}

export function zustandModelSource(spec: StoreSpec, typesPath: string, colocated: boolean, actionsPath: string | null = null): string {
  const stateTypes = [spec.name + "State", ...(spec.typeImports ?? [])].join(", ");
  return `${renderSeedImportBlock([imported("zustand/vanilla", "createStore")], [
    imported("zustand/vanilla", "StoreApi", true), imported(typesPath, stateTypes, true),
    ...(actionsPath ? [imported(actionsPath, "createUiStateActions")] : []),
  ])}

// ${spec.prefix}-engine=${spec.engine}; ${spec.owner} ${spec.module} store factory. Composition creates one instance per mounted feature scope.
// ${spec.prefix}-access=${spec.writes}: actions mode changes data through named actions; direct mode grants StoreApi.setState access.
// ${spec.prefix}-selectors=${spec.selectorLayout}: colocated keeps projections here; directory uses a separate selector responsibility.
export function create${spec.name}State(): StoreApi<${spec.name}State> {
  return createStore<${spec.name}State>()((set) => ({
    ${spec.field}: ${spec.initial},
    actions: ${actionsPath ? "createUiStateActions(set)" : `{
      ${spec.action}: (${spec.field}) => set({ ${spec.field} }),
      reset: () => set({ ${spec.field}: ${spec.initial} }),
    }`},
  }));
}

${colocated ? `\n${selectorDeclarations(spec)}` : ""}`;
}

export function zustandUiActionsSource(spec: StoreSpec, typesPath: string): string {
  return `${renderSeedImportBlock([], [
    imported("zustand/vanilla", "StoreApi", true), imported(typesPath, `${spec.name}State`, true),
  ])}

// ${spec.owner} named UI-state operations. Consumers receive these through the declared actions contract.
export function createUiStateActions(set: StoreApi<${spec.name}State>["setState"]): ${spec.name}State["actions"] {
  return {
    ${spec.action}: (${spec.field}) => set({ ${spec.field} }),
    reset: () => set({ ${spec.field}: ${spec.initial} }),
  };
}
`;
}

export function zustandSelectorsSource(spec: StoreSpec, typesPath: string): string {
  const stateTypes = [spec.name + "State", ...(spec.typeImports ?? [])].join(", ");
  return `import type { ${stateTypes} } from ${quote(typesPath)};

// ${spec.owner} selectors (${spec.prefix}-selectors=${spec.selectorLayout}): pure scalar projections for subscribed UI reads.
${selectorDeclarations(spec)}`;
}

export function zustandContextSource(spec: StoreSpec, typesPath: string): string {
  return `${renderSeedImportBlock([imported("react", "createContext")], [
    imported("zustand/vanilla", "StoreApi", true), imported(typesPath, `${spec.name}State`, true),
  ])}

// ${spec.owner} ${spec.module} context passes this provider instance's store to consumers.
// ${spec.prefix}-binding=${spec.bindingMode}; ${spec.prefix}-access=${spec.writes} (${spec.writes === "actions" ? "read-only store API plus declared actions" : "full vanilla StoreApi"}).
export const ${spec.name}StateContext = createContext<${consumerStoreType(spec)} | null>(null);
`;
}

export function zustandProviderSource(spec: StoreSpec, contextPath: string, modelPath: string): string {
  return `${renderSeedImportBlock([
    imported("react", "useState"), imported(contextPath, `${spec.name}StateContext`),
    imported(modelPath, `create${spec.name}State`),
  ], [imported("react", "ReactElement, ReactNode", true)])}

// ${spec.owner} UI runtime provider: composition mounts one instance per feature scope; remount resets its store.
interface ${spec.name}StateProviderProps {
  children?: ReactNode;
}

export function ${spec.name}StateProvider({ children }: ${spec.name}StateProviderProps): ReactElement {
  const [store] = useState(create${spec.name}State);
  return <${spec.name}StateContext.Provider value={store}>{children}</${spec.name}StateContext.Provider>;
}
`;
}

export function zustandBindingSource(spec: StoreSpec, contextPath: string, selectorPath: string, typesPath: string): string {
  const stateTypes = [spec.name + "State", ...(spec.typeImports ?? [])].join(", ");
  return `${renderSeedImportBlock([
    imported("react", "useContext"), imported("zustand", "useStore"),
    imported(contextPath, `${spec.name}StateContext`),
    imported(selectorPath, `${spec.selector}, select${spec.name}Actions`),
  ], [imported("zustand/vanilla", "StoreApi", true), imported(typesPath, stateTypes, true)])}

// ${spec.prefix}-binding=hooks: named hooks subscribe to one selector or the stable action object for this provider instance.
function use${spec.name}Store(): ${consumerStoreType(spec)} {
  const store = useContext(${spec.name}StateContext);
  if (!store) throw new Error("Render this consumer inside ${spec.name}StateProvider for its feature instance.");
  return store;
}

export function ${spec.hook}(): ${spec.consumerType ?? spec.type} {
  return useStore(use${spec.name}Store(), ${spec.selector});
}

export function use${spec.name}Actions(): ${spec.name}State["actions"] {
  return useStore(use${spec.name}Store(), select${spec.name}Actions);
}
`;
}

export function zustandPanelSource(
  spec: Omit<StoreSpec, "engine" | "initial" | "action" | "owner" | "writes">, owner: string,
  { bindingPath, contextPath, selectorPath }: { bindingPath: string | null; contextPath: string; selectorPath: string },
  exampleSet: string | null = null,
): string {
  const values = bindingPath
    ? [imported(bindingPath, `${spec.hook}, use${spec.name}Actions`)]
    : [imported("react", "useContext"), imported("zustand", "useStore"),
      imported(contextPath, `${spec.name}StateContext`), imported(selectorPath, `${spec.selector}, select${spec.name}Actions`)];
  const selectedValue = bindingPath
    ? `const value = ${spec.hook}();`
    : `const store = useContext(${spec.name}StateContext);
  if (!store) throw new Error("Render this consumer inside ${spec.name}StateProvider for its feature instance.");
  const value = useStore(store, ${spec.selector});`;
  const selectedActions = bindingPath
    ? `const actions = use${spec.name}Actions();`
    : `const actions = useStore(store, select${spec.name}Actions);`;

  if (exampleSet === "cart-state") {
    return `${renderSeedImportBlock(values, [imported("react", "ReactElement", true)])}

// Optional ${owner} ${spec.module} cart example. The summary subscribes to the same provider store as the editor.
export function ShoppingCart(): ReactElement {
  ${selectedValue}
  ${selectedActions}
  const addNotebook = () => {
    const notebook = value.find((item) => item.sku === "notebook");
    actions.setItems(notebook
      ? value.map((item) => item.sku === "notebook" ? { ...item, quantity: item.quantity + 1 } : item)
      : [...value, { sku: "notebook", name: "Notebook", quantity: 1 }]);
  };

  return <section aria-label=${quote(`${owner} cart`)}>
    <h2>Shopping cart</h2>
    {value.length === 0
      ? <p role="status">Your cart is empty.</p>
      : <ul>{value.map((item) => <li key={item.sku}>{item.name} × {item.quantity}</li>)}</ul>}
    <button type="button" onClick={addNotebook}>Add notebook</button>
    <button type="button" onClick={() => actions.reset()}>Empty cart</button>
    <CartSummary />
  </section>;
}

function CartSummary(): ReactElement {
  ${selectedValue}
  const itemCount = value.reduce((count, item) => count + item.quantity, 0);
  return <p role="status">{value.length} {value.length === 1 ? "product" : "products"}, {itemCount} {itemCount === 1 ? "item" : "items"} total.</p>;
}
`;
  }

  if (exampleSet === "order-draft") {
    return `${renderSeedImportBlock(values, [imported("react", "ReactElement", true)])}

// Optional ${owner} ${spec.module} example. The editor and preview subscribe to the same provider store.
export function OrderDraftForm(): ReactElement {
  return <section aria-label=${quote(`${owner} order draft`)}>
    <h2>Order draft</h2>
    <OrderDraftEditor />
    <OrderDraftPreview />
  </section>;
}

function OrderDraftEditor(): ReactElement {
  ${selectedValue}
  ${selectedActions}
  return <div>
    <label>Delivery instructions<textarea value={value} onChange={(event) => actions.editDeliveryInstructions(event.target.value)} /></label>
    <button type="button" onClick={() => actions.editDeliveryInstructions("Leave the parcel at reception.")}>Use standard instruction</button>
    <button type="button" onClick={() => actions.reset()}>Clear order draft</button>
  </div>;
}

function OrderDraftPreview(): ReactElement {
  ${selectedValue}
  return <aside aria-label="Order preview">
    <h3>Delivery instructions</h3>
    <p>{value || "No delivery instructions provided."}</p>
  </aside>;
}
`;
  }

  const state = `${selectedValue}\n  ${selectedActions}`;
  const content = spec.name === "Ui"
        ? `<label>Draft text<textarea value={value} onChange={(event) => actions.editDraft(event.target.value)} /></label>
    <p role="status">{value || "Empty draft"}</p>
    <button type="button" onClick={() => actions.reset()}>Reset draft</button>`
      : `<p role="status">{value ? "Selected: " + value : "No item selected"}</p>
    <button type="button" onClick={() => actions.selectItem("item-1")}>Select first item</button>
    <button type="button" onClick={() => actions.reset()}>Reset selection</button>`;
  const title = spec.name === "Ui" ? "Shared draft" : "Application selection";
  const label = spec.name === "Ui" ? `${owner} shared draft` : `${owner} application selection`;
  return `${renderSeedImportBlock(values, [imported("react", "ReactElement", true)])}

// Optional ${owner} ${spec.module} consumer example using ${spec.prefix}-binding=${spec.bindingMode} and ${spec.prefix}-selectors=${spec.selectorLayout}.
export function ${spec.name}StatePanel(): ReactElement {
  ${state}
  return <section aria-label=${quote(label)}>
    <h2>${title}</h2>
    ${content}
  </section>;
}
`;
}
