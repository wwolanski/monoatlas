import type { ReferenceArchitecture, ResolvedLibraryIntegration } from "#src/features/architecture/index.js";
import type { Example, SeedNode, SourceEntry, ClientDesign, RuntimeContribution } from "#src/features/seed/infrastructure/generation/generation-model.js";
import { exampleFilePath, exampleNodeId, exampleSourceMetadata, starterSourceMetadata } from "#src/features/seed/infrastructure/generation/seed-source-metadata.js";
import {
  xstateActorProviderSource, xstateActorTypesSource, xstateBindingSource, xstateCompositionProviderSource,
  xstateContextSource, xstateEffectSource, xstateMachineSource, xstatePanelSource, xstateTypesSource,
} from "#src/features/seed/infrastructure/generation/xstate-runtime-source.js";

/** Render pure workflow logic, injected effects and feature-scoped React actors. */
export function createXstateSeedSource(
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
    if (!path.startsWith(`${design.paths.source}/`)) throw new TypeError("XState runtime paths must be inside paths.source.");
    return `@/${path.slice(design.paths.source.length + 1).replace(/\.tsx?$/, ".js")}`;
  };
  const add = (node: SeedNode, filename: string, content: string, example: Example | null = null) => {
    const path = example ? exampleFilePath(node, filename) : filename ? `${node.path}/${filename}` : node.path;
    const previous = entries.get(path);
    if (previous && filename && !example) throw new TypeError(`XState runtime file conflicts with a selected seed file: ${path}.`);
    const artifact = filename || node.path.slice(node.path.lastIndexOf("/") + 1);
    const entry: SourceEntry = {
      ...(previous ?? node), path, kind: "file", content, technical: false,
      nodeId: previous?.nodeId ?? (example ? exampleNodeId(node.nodeId, example.id, artifact) :
        filename ? `${node.nodeId}.xstate-${filename.replaceAll(/[/.]/g, "-")}` : node.nodeId),
      ...(example ? exampleSourceMetadata(example, example.owner) : starterSourceMetadata()),
      open: false, allowFiles: false,
      templateId: "seed.runtime.xstate", templateVersion: 1,
    };
    entries.set(path, entry);
    output.push(entry);
    return path;
  };
  for (const integration of integrations) {
    if (integration.id !== "xstate") throw new TypeError(`Unknown XState integration "${integration.id}".`);
    const reference = references.find((entry) => entry.nodes.some((node) => node.role === "feature" && node.owner === integration.owner));
    if (!reference) throw new TypeError(`XState integration needs its feature owner "${integration.owner}".`);
    const example = selectedExamples.find((entry) => entry.id === integration.seed?.example && entry.owner === integration.owner) ?? null;
    if (!example && !startersEnabled) continue;
    const node = (id: string) => {
      const result = reference.nodes.find((entry) => entry.nodeId === id);
      if (!result) throw new TypeError(`XState runtime needs resolved seed node "${id}" for "${integration.owner}".`);
      return result;
    };
    const hookPlacement = reference.decisionRecord.find((entry) => entry.id === "ui-hooks" && entry.active)?.value ?? "directory";
    const typesNode = node("feature.workflow-state");
    const machineNode = node("feature.workflow-state.definition");
    const runtimeNode = node("feature.workflow-state.runtime");
    const effectsNode = node("feature.workflow-state.effects");
    const compositionNode = node("feature.composition");
    const bindingNode = node("feature.workflow-state.bindings");
    const requiredNodes = [typesNode, machineNode, runtimeNode, effectsNode, compositionNode, bindingNode];
    if (!example && requiredNodes.some((entry) => entry.kind === "file" && !entries.has(entry.path))) continue;
    const types = add(typesNode, example ? "order-fulfillment.types.ts" : "workflow.types.ts", xstateTypesSource(integration.owner), example);
    const machine = add(machineNode, example ? "fulfill-order.ts" : "", xstateMachineSource(integration.owner, alias(types)), example);
    const actorTypes = add(typesNode, example ? "order-fulfillment-actor.types.ts" : "workflow-actor.types.ts", xstateActorTypesSource(integration.owner, alias(machine)), example);
    const context = add(runtimeNode, example ? "order-fulfillment-context.ts" : "workflow-context.ts", xstateContextSource(integration.owner, alias(actorTypes)), example);
    const effect = add(effectsNode, example ? "submit-order.ts" : "execute-workflow.ts", xstateEffectSource(integration.owner, alias(types), example?.id), example);
    const uiProvider = add(runtimeNode, example ? "order-fulfillment-provider.tsx" : "workflow-provider.tsx", xstateActorProviderSource(integration.owner, alias(context), alias(actorTypes)), example);
    const provider = add(compositionNode, example ? "order-fulfillment-runtime.tsx" : "workflow-scope.tsx", xstateCompositionProviderSource(
      integration.owner, alias(uiProvider), alias(machine), alias(effect), alias(types),
    ), example);
    const binding = add(bindingNode, example ? "use-order-fulfillment.ts" : "use-workflow.ts", xstateBindingSource(integration.owner, hookPlacement, alias(context), alias(machine), alias(actorTypes)), example);
    entrypoints.push(binding);
    featureProviders.push({ owner: integration.owner, path: provider, exportName: "WorkflowProvider" });
    if (example || startersEnabled) {
      const catalogPanel = example && reference.nodes.find((entry) => entry.kind === "file" && entry.owner === integration.owner && entry.exampleSet === example.id);
      const panelNode = catalogPanel ?? node("feature.ui-components");
      const panel = add(panelNode, catalogPanel ? "" : example ? "order-fulfillment.tsx" : "workflow-panel.tsx", xstatePanelSource(integration.owner, alias(binding), example?.id), example);
      examples.push({ owner: integration.owner, path: panel, exportName: example ? "OrderFulfillmentPanel" : "WorkflowPanel" });
    }
  }
  return { entries: output, featureProviders, examples, entrypoints, tooling: {
    readme: "XState workflows own process state only. Composition injects an infrastructure effect and mounts one actor per feature instance; unmount stops the actor and aborts pending work. START runs an operation, RETRY retries failures and CANCEL leaves the active invocation. Effects receive AbortSignal; XState discards results from stopped invocations. Query retains server data and Zustand retains shared client state. Optional workflow panels can be removed while keeping the runtime. Subscription APIs remain explicit Knip entrypoints.",
  } };
}
