import { describe, expect, it } from "vitest";

import { createSeedDesign, createSeedProject } from "#src/public/architecture.js";

function generated({ selector = "colocated", examples = false, engine = "react", excluded = [], starters = true }: {
  selector?: "colocated" | "directory"; examples?: boolean; engine?: "react" | "zustand" | "custom";
  excluded?: { nodeId: string; owner: string }[]; starters?: boolean;
} = {}) {
  const featureNames = ["orders"];
  return createSeedProject(createSeedDesign({
    applications: { client: { kind: "react-client", root: "client" } },
    featureNames,
    architecture: {
      extensions: { "ui-state": true },
      decisions: {
        "ui-state-engine": engine,
        "ui-state-binding": "hooks",
        "ui-state-access": "actions",
        "ui-state-selectors": selector,
      },
    },
    selection: {
      starters,
      excluded,
      ...(examples ? { examples: [{ id: "product-filters", owner: "orders" }] } : {}),
    },
  }));
}

function files(project: ReturnType<typeof createSeedProject>) {
  return Object.fromEntries(project.entries.filter((entry) => entry.kind === "file")
    .map((entry) => [entry.path, entry.content]));
}

describe("native React UI-state seed runtime", () => {
  it("omits optional state and UI placeholders for a minimal new design", () => {
    const output = files(generated({ starters: false }));
    expect(output["client/src/features/orders/ui/state/store/state.ts"]).toBeUndefined();
    expect(output["client/src/features/orders/ui/providers/ui-state/ui-state-provider.tsx"]).toBeUndefined();
    expect(output["client/src/features/orders/ui/components/greeting-form.tsx"]).toBeUndefined();
  });

  it("generates a pure model and separate provider, context, binding and feature scope without requiring a demo", () => {
    const project = generated();
    const output = files(project);

    expect(output["client/src/features/orders/ui/state/store/state.ts"]).toContain("export function uiStateReducer");
    expect(output["client/src/features/orders/ui/state/store/state.ts"]).toContain("ui-state-selectors=colocated");
    expect(output["client/src/features/orders/ui/state/store/state.types.ts"]).toContain("ui-state-engine=react");
    expect(output["client/src/features/orders/ui/state/store/state.ts"]).toContain("selectedItemId: string | null");
    expect(output["client/src/features/orders/ui/state/store/state.ts"]).not.toMatch(/from ["']react["']/);
    expect(output["client/src/features/orders/ui/providers/ui-state/ui-state-context.ts"]).toContain("createContext<UiStateContextValue | null>");
    expect(output["client/src/features/orders/ui/providers/ui-state/ui-state-context.ts"]).toContain("provider instance's state and dispatch");
    expect(output["client/src/features/orders/ui/providers/ui-state/ui-state-provider.tsx"]).toContain("useReducer(uiStateReducer");
    expect(output["client/src/features/orders/ui/providers/ui-state/ui-state-provider.tsx"]).toContain("Each mount owns fresh state for that feature instance");
    expect(output["client/src/features/orders/ui/hooks/ui-state/use-ui-state.ts"]).toContain("useUiState must be rendered inside UiStateProvider");
    expect(output["client/src/features/orders/ui/hooks/ui-state/use-ui-state.ts"]).toContain("ui-state-binding=hooks and ui-state-access=actions");
    expect(output["client/src/features/orders/composition/ui-state-scope.tsx"]).toContain("UiStateProvider>{children}");
    expect(output["client/src/features/orders/index.ts"]).toContain("FeatureUiStateScope");
    expect(output["client/src/features/orders/index.ts"]).not.toContain("UiStateProvider");
    expect(output["client/src/app/main.ts"]).toContain("FeatureUiStateScope");
    expect(output["client/src/features/orders/ui/components/greeting-form.tsx"])
      .toContain('import { useUiState } from "@/features/orders/ui/hooks/ui-state/use-ui-state.js";');
    expect(output["client/src/features/orders/ui/components/greeting-form.tsx"])
      .toContain("const { draftText: name, actions } = useUiState();");
    expect(output["client/src/features/orders/ui/components/greeting-form.tsx"])
      .toContain("const setName = actions.editDraft;");
    expect(output["client/src/features/orders/ui/components/greeting-form.tsx"])
      .not.toContain('const [name, setName] = useState("");');
    expect(output["client/src/features/orders/ui/components/state-selection-panel.tsx"]).toBeUndefined();
  });

  it.each(["colocated", "directory"] as const)("generates the native selectors in the selected %s layout", (selector) => {
    const output = files(generated({ selector, examples: true }));
    const modelPath = "client/src/features/orders/ui/state/store/_product-filters.example.ts";
    const actualSelectorPath = selector === "directory"
      ? "client/src/features/orders/ui/state/selectors/_product-filter-selectors.example.ts"
      : modelPath;

    expect(output[actualSelectorPath]).toContain("selectCategoryId");
    expect(output[actualSelectorPath]).toContain(`ui-state-selectors=${selector}`);
    expect(output[actualSelectorPath]).toContain("selectSearchPhrase");
    expect(output["client/src/features/orders/ui/hooks/ui-state/_use-product-filters.example.ts"])
      .toContain("selectHasCategory");
    expect(output["client/src/features/orders/ui/components/_product-list.example.tsx"])
      .toContain("hasCategory");
    expect(output["client/src/features/orders/ui/components/_product-search.example.tsx"])
      .toContain("actions.editSearchPhrase(event.target.value)");
    expect(output["client/src/features/orders/composition/_product-filters.example.tsx"])
      .toContain("ProductList");
    expect(output["client/src/features/orders/composition/_product-filters-scope.example.tsx"])
      .toContain("ProductFiltersProvider>{children}");
    expect(output["client/src/features/orders/index.ts"]).toContain("FeatureProductFiltersScope");
    expect(output["client/src/features/orders/index.ts"]).not.toContain("UiStateProvider");
    expect(output["client/src/features/orders/composition/greeting-feature.tsx"])
      .toContain("<ProductFilters />");
  });

  it("does not generate a native runtime for contract-only state engines or a disabled extension", () => {
    const contractOnly = files(generated({ engine: "zustand" }));
    const disabled = files(createSeedProject(createSeedDesign({ applications: { client: { kind: "react-client", root: "client" } }, featureNames: ["orders"],
      selection: { starters: true } })));

    expect(disabled["client/src/features/orders/ui/components/greeting-form.tsx"])
      .toContain('const [name, setName] = useState("");');
    expect(disabled["client/src/features/orders/ui/components/greeting-form.tsx"]).not.toContain("useUiState");
    expect(contractOnly["client/src/features/orders/ui/components/greeting-form.tsx"])
      .toContain('const [name, setName] = useState("");');
    expect(contractOnly["client/src/features/orders/ui/providers/ui-state/ui-state-provider.tsx"])
      .not.toContain("useReducer(uiStateReducer");
    expect(disabled["client/src/features/orders/ui/providers/ui-state/ui-state-provider.tsx"]).toBeUndefined();
    expect(disabled["client/src/features/orders/composition/ui-state-scope.tsx"]).toBeUndefined();
  });

  it.each([
    ["model", "colocated", "feature.ui-state.definition"],
    ["directory selectors", "directory", "feature.ui-selectors-directory"],
  ] as const)("omits the neutral runtime when its optional %s source file is excluded", (_label, selector, nodeId) => {
    const project = generated({
      selector,
      excluded: [{ nodeId, owner: "orders" }],
    });
    expect(project.design.selection.excluded).toContainEqual({ nodeId, owner: "orders" });
    const output = files(project);
    const uiStateStore = output["client/src/features/orders/ui/state/store/state.ts"];
    expect(uiStateStore === undefined).toBe(selector === "colocated");
    expect(uiStateStore?.includes("export function uiStateReducer") ?? false).toBe(false);
    expect(output["client/src/features/orders/ui/hooks/ui-state/use-ui-state.ts"]).toBeUndefined();
    expect(output["client/src/features/orders/ui/providers/ui-state/ui-state-provider.tsx"]).toBeUndefined();
  });

  it("allows contract-only state exclusions and preserves exclusions for inactive selector choices", () => {
    const model = { nodeId: "feature.ui-state.definition", owner: "orders" };
    const custom = generated({ engine: "custom", excluded: [model] });
    expect(custom.design.selection.excluded).toContainEqual(model);
    expect(files(custom)["client/src/features/orders/ui/state/store/state.ts"]).toBeUndefined();
    expect(files(custom)["client/src/features/orders/ui/providers/ui-state/ui-state-provider.tsx"]).toBeUndefined();

    const colocated = generated({ selector: "colocated" });
    expect(files(colocated)["client/src/features/orders/ui/state/selectors.ts"]).toBeUndefined();
    expect(files(colocated)["client/src/features/orders/ui/state/selectors/selectors.ts"]).toBeUndefined();
  });
});
