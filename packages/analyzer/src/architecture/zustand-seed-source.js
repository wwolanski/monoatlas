import {
  zustandBindingSource, zustandContextSource, zustandModelSource, zustandPanelSource,
  zustandProviderSource, zustandSelectorsSource, zustandTypesSource,
} from "#src/architecture/zustand-runtime-source.js";

const SPECS = Object.freeze({
  zustand: {
    module: "client-state", prefix: "state", name: "Application", basename: "application-state",
    store: "feature.client-state.application.state", definition: "feature.store", runtime: "feature.client-state.runtime",
    binding: "feature.client-state.bindings", selectorPrefix: "feature.state-selectors", example: "zustand-state",
    field: "selectedItemId", type: "string | null", initial: "null", action: "selectItem",
    selector: "selectSelectedItemId", hook: "useApplicationSelectedItemId",
  },
  "zustand-ui": {
    module: "ui-state", prefix: "ui-state", name: "Ui", basename: "ui-state",
    store: "feature.ui-state", definition: "feature.ui-state.definition", runtime: "feature.ui-state.runtime",
    binding: "feature.ui-state.bindings", selectorPrefix: "feature.ui-state-selectors", example: "zustand-ui-state",
    field: "draftText", type: "string", initial: '""', action: "editDraft",
    selector: "selectDraftText", hook: "useUiDraftText",
  },
});

const decision = (reference, id) => reference.decisionRecord.find((entry) => entry.id === id && entry.active)?.value;

/** Render feature-owned vanilla stores and mount each instance in composition. */
export function createZustandSeedSource(design, references, sourceEntries, integrations, selectedExamples) {
  const entries = new Map(sourceEntries.map((entry) => [entry.path, entry]));
  const output = [];
  const featureProviders = [];
  const examples = [];
  const entrypoints = [];
  const alias = (path) => {
    if (!path.startsWith(`${design.paths.source}/`)) throw new TypeError("Zustand runtime paths must be inside paths.source.");
    return `@/${path.slice(design.paths.source.length + 1).replace(/\.tsx?$/, ".js")}`;
  };
  const add = (node, filename, content) => {
    const path = filename ? `${node.path}/${filename}` : node.path;
    const previous = entries.get(path);
    if (filename && previous) throw new TypeError(`Zustand runtime file conflicts with a selected seed file: ${path}.`);
    const entry = {
      ...(previous ?? node), path, kind: "file", content, technical: false,
      nodeId: filename ? `${node.nodeId}.zustand-${filename.replaceAll(/[/.]/g, "-")}` : node.nodeId,
      contentKind: previous?.contentKind ?? "example", required: previous?.required ?? false,
      presence: previous?.presence ?? "optional", open: false, allowFiles: false,
      templateId: "seed.runtime.zustand", templateVersion: 1,
      reason: previous?.reason ?? { code: "runtime-example", message: "Editable Zustand runtime; example filenames and behavior are not required by the checker." },
    };
    entries.set(path, entry);
    output.push(entry);
    return path;
  };
  for (const integration of integrations) {
    const definitionSpec = SPECS[integration.id];
    if (!definitionSpec) throw new TypeError(`Unknown Zustand integration "${integration.id}".`);
    const reference = references.find((entry) => entry.nodes.some((node) => node.role === "feature" && node.owner === integration.owner));
    if (!reference) throw new TypeError(`Zustand integration needs its feature owner "${integration.owner}".`);
    const spec = {
      ...definitionSpec,
      owner: integration.owner,
      engine: "zustand",
      writes: decision(reference, `${definitionSpec.prefix}-access`) ?? "actions",
      bindingMode: decision(reference, `${definitionSpec.prefix}-binding`) ?? "direct",
    };
    const node = (id) => {
      const result = reference.nodes.find((entry) => entry.nodeId === id);
      if (!result || !entries.has(result.path)) throw new TypeError(`Zustand runtime needs selected seed node "${id}" for "${integration.owner}".`);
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
      selectorNode = node(selectedFile.nodeId);
    } else if (selectorChoice !== "colocated") throw new TypeError(`Unsupported Zustand selector choice "${selectorChoice}".`);
    const typesPath = add(store, "state.types.ts", zustandTypesSource(spec));
    const modelPath = add(definition, "", zustandModelSource(spec, alias(typesPath), selectorChoice === "colocated"));
    const selectorPath = selectorChoice === "colocated" ? modelPath
      : add(selectorNode, "", zustandSelectorsSource(spec, alias(typesPath)));
    const contextPath = add(runtime, `${spec.basename}-context.ts`, zustandContextSource(spec, alias(typesPath)));
    const providerPath = add(runtime, `${spec.basename}-provider.tsx`, zustandProviderSource(spec, alias(contextPath), alias(modelPath)));
    const bindingPath = decision(reference, `${spec.prefix}-binding`) === "hooks"
      ? add(node(spec.binding), `use-${spec.basename}.ts`, zustandBindingSource(spec, alias(contextPath), alias(selectorPath), alias(typesPath))) : null;
    // These editable subscription APIs are usable even when the optional consumer is omitted.
    entrypoints.push(bindingPath ?? selectorPath);
    featureProviders.push({ owner: integration.owner, path: providerPath, exportName: `${spec.name}StateProvider` });
    if (selectedExamples.some((entry) => entry.id === spec.example && entry.owner === integration.owner)) {
      const panel = add(node("feature.ui-components"), `${spec.basename}-panel.tsx`, zustandPanelSource(spec, integration.owner, {
        bindingPath: bindingPath && alias(bindingPath), contextPath: alias(contextPath), selectorPath: alias(selectorPath),
      }));
      examples.push({ owner: integration.owner, path: panel, exportName: `${spec.name}StatePanel` });
    }
  }
  return { entries: output, featureProviders, examples, entrypoints, tooling: {
    readme: "Zustand stores are feature instance factories. Composition mounts independent providers; remount resets their data. Subscribe through named scalar selectors and stable action references. Optional state panels can be removed without removing the runtime. Subscription APIs are explicit Knip entrypoints so a seed without example consumers remains usable.",
  } };
}
