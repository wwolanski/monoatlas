import type { ReferenceArchitecture, ResolvedLibraryIntegration } from "#src/features/architecture/index.js";
import type { Example, SeedNode, SourceEntry, ClientDesign, RuntimeContribution } from "#src/features/seed/infrastructure/generation/generation-model.js";
import { exampleFilePath, exampleNodeId, exampleSourceMetadata, starterSourceMetadata } from "#src/features/seed/infrastructure/generation/seed-source-metadata.js";
import {
  zustandBindingSource, zustandContextSource, zustandModelSource, zustandPanelSource,
  zustandProviderSource, zustandSelectorsSource, zustandTypesSource, zustandUiActionsSource,
} from "#src/features/seed/infrastructure/generation/zustand-runtime-source.js";

const SPECS = Object.freeze({
  zustand: {
    module: "client-state", prefix: "state", name: "Application", basename: "application-state",
    store: "feature.client-state.application.state", definition: "feature.store", runtime: "feature.client-state.runtime",
    binding: "feature.client-state.bindings", selectorPrefix: "feature.state-selectors", example: "cart-state",
    field: "selectedItemId", type: "string | null", initial: "null", action: "selectItem",
    selector: "selectSelectedItemId", hook: "useSelectedItemId",
  },
  "zustand-ui": {
    module: "ui-state", prefix: "ui-state", name: "Ui", basename: "ui-state",
    store: "feature.ui-state", definition: "feature.ui-state.definition", runtime: "feature.ui-state.runtime",
    binding: "feature.ui-state.bindings", selectorPrefix: "feature.ui-state-selectors", example: "order-draft",
    field: "draftText", type: "string", initial: '""', action: "editDraft",
    selector: "selectDraftText", hook: "useUiDraftText",
  },
});

const decision = (reference: ReferenceArchitecture, id: string) => reference.decisionRecord.find((entry) => entry.id === id && entry.active)?.value;

/** Render feature-owned vanilla stores and mount each instance in composition. */
export function createZustandSeedSource(
  design: ClientDesign, references: readonly ReferenceArchitecture[], sourceEntries: readonly SourceEntry[],
  integrations: readonly ResolvedLibraryIntegration[], selectedExamples: readonly Example[] = [],
  startersEnabled = design.selection.starters !== false,
): RuntimeContribution & { entries: SourceEntry[] } {
  const entries = new Map(sourceEntries.map((entry) => [entry.path, entry]));
  const output: SourceEntry[] = [];
  const featureProviders = [];
  const examples = [];
  const entrypoints = [];
  const alias = (path: string) => {
    if (!path.startsWith(`${design.paths.source}/`)) throw new TypeError("Zustand runtime paths must be inside paths.source.");
    return `@/${path.slice(design.paths.source.length + 1).replace(/\.tsx?$/, ".js")}`;
  };
  const add = (node: SeedNode, filename: string, content: string, example: Example | null = null) => {
    const path = example ? exampleFilePath(node, filename) : filename ? `${node.path}/${filename}` : node.path;
    const previous = entries.get(path);
    if (previous && filename && !example) throw new TypeError(`Zustand runtime file conflicts with a selected seed file: ${path}.`);
    const artifact = filename || node.path.slice(node.path.lastIndexOf("/") + 1);
    const entry: SourceEntry = {
      ...(previous ?? node), path, kind: "file", content, technical: false,
      nodeId: previous?.nodeId ?? (example ? exampleNodeId(node.nodeId, example.id, artifact) :
        filename ? `${node.nodeId}.zustand-${filename.replaceAll(/[/.]/g, "-")}` : node.nodeId),
      ...(example ? exampleSourceMetadata(example, example.owner) : starterSourceMetadata()),
      open: false, allowFiles: false,
      templateId: "seed.runtime.zustand", templateVersion: 1,
    };
    entries.set(path, entry);
    output.push(entry);
    return path;
  };
  for (const integration of integrations) {
    const definitionSpec = SPECS[integration.id as keyof typeof SPECS];
    if (!definitionSpec) throw new TypeError(`Unknown Zustand integration "${integration.id}".`);
    const reference = references.find((entry) => entry.nodes.some((node) => node.role === "feature" && node.owner === integration.owner));
    if (!reference) throw new TypeError(`Zustand integration needs its feature owner "${integration.owner}".`);
    const example = selectedExamples.find((entry) => entry.id === integration.seed?.example && entry.owner === integration.owner) ?? null;
    if (!example && !startersEnabled) continue;
    const spec: typeof definitionSpec & { owner: string; engine: string; writes: string; bindingMode: string; selectorLayout?: string } = {
      ...definitionSpec,
      owner: integration.owner,
      engine: "zustand",
      writes: decision(reference, `${definitionSpec.prefix}-access`) ?? "actions",
      bindingMode: decision(reference, `${definitionSpec.prefix}-binding`) ?? "direct",
    };
    if (example?.id === "cart-state") Object.assign(spec, {
      name: "Cart", basename: "cart",
      field: "items", type: "readonly CartLine[]", initial: "[]", action: "setItems",
      selector: "selectCartItems", hook: "useCartItems",
      consumerType: 'CartState["items"]',
      extraTypes: "interface CartLine { readonly sku: string; readonly name: string; readonly quantity: number; }\n",
    });
    if (example?.id === "order-draft") Object.assign(spec, {
      name: "OrderDraft", basename: "order-draft", field: "deliveryInstructions",
      action: "editDeliveryInstructions", selector: "selectDeliveryInstructions", hook: "useOrderDraftText",
    });
    const node = (id: string) => {
      const result = reference.nodes.find((entry) => entry.nodeId === id);
      if (!result) throw new TypeError(`Zustand runtime needs resolved seed node "${id}" for "${integration.owner}".`);
      return result;
    };
    const store = node(spec.store);
    const definition = node(spec.definition);
    const runtime = node(spec.runtime);
    const selectorChoice = decision(reference, `${spec.prefix}-selectors`) ?? "colocated";
    spec.selectorLayout = selectorChoice;
    let selectorNode = definition;
    if (selectorChoice === "directory") {
      const directory = node(`${spec.selectorPrefix}.directory.state-selectors`);
      const selectedFile = reference.nodes.find((entry) => entry.kind === "file" && entry.stateRole === "selector" && entry.path.startsWith(`${directory.path}/`));
      if (!selectedFile) throw new TypeError("Zustand directory selectors need their resolved selector file.");
      selectorNode = selectedFile;
    } else if (selectorChoice !== "colocated") throw new TypeError(`Unsupported Zustand selector choice "${selectorChoice}".`);
    let actionsNode = null;
    let actionsChoice = "colocated";
    if (spec.module === "ui-state") {
      actionsChoice = decision(reference, "ui-state-actions") ?? "colocated";
      if (actionsChoice === "directory") {
        const directory = node("feature.ui-state-actions.directory.state-actions");
        actionsNode = reference.nodes.find((entry) => entry.nodeId === "feature.ui-actions-directory" && entry.module === "ui-state" &&
          entry.stateRole === "action" && entry.path.startsWith(`${directory.path}/`));
        if (!actionsNode) throw new TypeError("Zustand directory UI-state actions need their resolved actions file.");
      } else if (actionsChoice !== "colocated") throw new TypeError(`Unsupported Zustand UI-state actions choice "${actionsChoice}".`);
    }
    const bindingMode = decision(reference, `${spec.prefix}-binding`);
    const binding = bindingMode === "hooks" ? node(spec.binding) : null;
    const requiredNodes = [store, definition, runtime, selectorChoice === "directory" ? selectorNode : null, actionsNode, binding].filter((node) => node != null);
    if (!example && requiredNodes.some((entry) => entry.kind === "file" && !entries.has(entry.path))) continue;

    const typesPath = add(store, example ? `${spec.basename}.types.ts` : "state.types.ts", zustandTypesSource(spec), example);
    const actionsPath = actionsNode ? add(actionsNode, example ? `${spec.basename}-actions.ts` : "", zustandUiActionsSource(spec, alias(typesPath)), example) : null;
    const modelPath = add(definition, example ? `${spec.basename}-store.ts` : "", zustandModelSource(spec, alias(typesPath), selectorChoice === "colocated", actionsPath && alias(actionsPath)), example);
    const selectorPath = selectorChoice === "colocated" ? modelPath
      : add(selectorNode, example ? `${spec.basename}-selectors.ts` : "", zustandSelectorsSource(spec, alias(typesPath)), example);
    const contextPath = add(runtime, `${spec.basename}-context.ts`, zustandContextSource(spec, alias(typesPath)), example);
    const providerPath = add(runtime, `${spec.basename}-provider.tsx`, zustandProviderSource(spec, alias(contextPath), alias(modelPath)), example);
    const bindingPath = binding
      ? add(binding, `use-${spec.basename}.ts`, zustandBindingSource(spec, alias(contextPath), alias(selectorPath), alias(typesPath)), example) : null;
    // These editable subscription APIs are usable even when the optional consumer is omitted.
    entrypoints.push(bindingPath ?? selectorPath);
    featureProviders.push({ owner: integration.owner, path: providerPath, exportName: `${spec.name}StateProvider` });
    if (example || startersEnabled) {
      const catalogPanel = example && reference.nodes.find((entry) => entry.kind === "file" && entry.owner === integration.owner && entry.exampleSet === example.id);
      const panelNode = catalogPanel ?? node("feature.ui-components");
      const panelFilename = catalogPanel ? "" : example ? (example.id === "cart-state" ? "shopping-cart.tsx" : "order-draft-form.tsx") : `${spec.basename}-panel.tsx`;
      const panel = add(panelNode, panelFilename, zustandPanelSource(spec, integration.owner, {
        bindingPath: bindingPath && alias(bindingPath), contextPath: alias(contextPath), selectorPath: alias(selectorPath),
      }, example?.id), example);
      examples.push({ owner: integration.owner, path: panel, exportName: example ? (example.id === "cart-state" ? "ShoppingCart" : "OrderDraftForm") : `${spec.name}StatePanel` });
    }
  }
  return { entries: output, featureProviders, examples, entrypoints, tooling: {
    readme: "Zustand stores are feature instance factories. Composition mounts independent providers; remount resets their data. Subscribe through named scalar selectors and stable action references. Optional state panels can be removed without removing the runtime. Subscription APIs are explicit Knip entrypoints so a seed without example consumers remains usable.",
  } };
}
