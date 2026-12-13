import ts from "typescript";
import { describe, expect, it } from "vitest";

import { zustandPanelSource } from "#src/features/seed/infrastructure/generation/zustand-runtime-source.js";

function panel(spec: Parameters<typeof zustandPanelSource>[0], exampleSet: Parameters<typeof zustandPanelSource>[3], binding: "hooks" | "direct" = "hooks") {
  const bindingPath = binding === "hooks" ? "@/features/orders/ui/hooks/use-state.js" : null;
  return zustandPanelSource(spec, "orders", {
    bindingPath,
    contextPath: "@/features/orders/ui/state/state-context.js",
    selectorPath: "@/features/orders/ui/state/selectors.js",
  }, exampleSet);
}

function expectValidTsx(source: string) {
  const result = ts.transpileModule(source, {
    fileName: "scenario.tsx",
    reportDiagnostics: true,
    compilerOptions: { jsx: ts.JsxEmit.Preserve },
  });
  expect(result.diagnostics?.map(({ messageText }) => messageText)).toEqual([]);
}

const cartSpec: Parameters<typeof zustandPanelSource>[0] = {
  name: "Cart", module: "client-state", prefix: "state", bindingMode: "hooks", selectorLayout: "colocated",
  hook: "useCartItems", selector: "selectCartItems", field: "items", type: "readonly CartLine[]",
};

const orderDraftSpec: Parameters<typeof zustandPanelSource>[0] = {
  name: "OrderDraft", module: "ui-state", prefix: "ui-state", bindingMode: "hooks", selectorLayout: "colocated",
  hook: "useOrderDraftText", selector: "selectOrderDraftText", field: "deliveryInstructions", type: "string",
};

describe("Zustand domain examples", () => {
  it.each(["hooks", "direct"] as const)('%s cart example adds quantity by SKU and has a separate summary subscriber', (binding) => {
    const source = panel(cartSpec, "cart-state", binding);

    expect(source).toContain("export function ShoppingCart(): ReactElement");
    expect(source).toContain("function CartSummary(): ReactElement");
    expect(source).toContain('value.find((item) => item.sku === "notebook")');
    expect(source).toContain("quantity: item.quantity + 1");
    expect(source).toContain("Your cart is empty.");
    expect(source).toContain("value.reduce((count, item) => count + item.quantity, 0)");
    expect(source.match(/sku: "notebook", name: "Notebook", quantity: 1/g)).toHaveLength(1);
    const bindingExpression = binding === "hooks" ? "useCartItems()" : "useStore(store, selectCartItems)";
    expect(source).toContain(bindingExpression);
    expectValidTsx(source);
  });

  it.each(["hooks", "direct"] as const)('%s order draft separates editor and preview over delivery instructions', (binding) => {
    const source = panel(orderDraftSpec, "order-draft", binding);

    expect(source).toContain("export function OrderDraftForm(): ReactElement");
    expect(source).toContain("function OrderDraftEditor(): ReactElement");
    expect(source).toContain("function OrderDraftPreview(): ReactElement");
    expect(source).toContain("<OrderDraftEditor />");
    expect(source).toContain("<OrderDraftPreview />");
    expect(source).toContain("actions.editDeliveryInstructions(event.target.value)");
    expect(source).toContain("value || \"No delivery instructions provided.\"");
    expect(source).not.toContain("actions.editDraft");
    const bindingExpression = binding === "hooks" ? /useOrderDraftText\(\)/g : /useStore\(store, selectOrderDraftText\)/g;
    expect(source.match(bindingExpression)).toHaveLength(2);
    expectValidTsx(source);
  });
});
