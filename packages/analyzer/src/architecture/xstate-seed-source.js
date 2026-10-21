import {
  xstateActorProviderSource, xstateActorTypesSource, xstateBindingSource, xstateCompositionProviderSource,
  xstateContextSource, xstateEffectSource, xstateMachineSource, xstatePanelSource, xstateTypesSource,
} from "#src/architecture/xstate-runtime-source.js";

/** Render pure workflow logic, injected effects and feature-scoped React actors. */
export function createXstateSeedSource(design, references, sourceEntries, integrations, selectedExamples = []) {
  const entries = new Map(sourceEntries.map((entry) => [entry.path, entry]));
  const output = [];
  const featureProviders = [];
  const examples = [];
  const entrypoints = [];
  const alias = (path) => {
    if (!path.startsWith(`${design.paths.source}/`)) throw new TypeError("XState runtime paths must be inside paths.source.");
    return `@/${path.slice(design.paths.source.length + 1).replace(/\.tsx?$/, ".js")}`;
  };
  const add = (node, filename, content) => {
    const path = filename ? `${node.path}/${filename}` : node.path;
    const previous = entries.get(path);
    if (filename && previous) throw new TypeError(`XState runtime file conflicts with a selected seed file: ${path}.`);
    const entry = {
      ...(previous ?? node), path, kind: "file", content, technical: false,
      nodeId: filename ? `${node.nodeId}.xstate-${filename.replaceAll(/[/.]/g, "-")}` : node.nodeId,
      contentKind: previous?.contentKind ?? "example", required: previous?.required ?? false,
      presence: previous?.presence ?? "optional", open: false, allowFiles: false,
      templateId: "seed.runtime.xstate", templateVersion: 1,
      reason: previous?.reason ?? { code: "runtime-example", message: "Editable XState runtime; example filenames and behavior are not required by the checker." },
    };
    entries.set(path, entry);
    output.push(entry);
    return path;
  };
  for (const integration of integrations) {
    if (integration.id !== "xstate") throw new TypeError(`Unknown XState integration "${integration.id}".`);
    const reference = references.find((entry) => entry.nodes.some((node) => node.role === "feature" && node.owner === integration.owner));
    if (!reference) throw new TypeError(`XState integration needs its feature owner "${integration.owner}".`);
    const node = (id) => {
      const result = reference.nodes.find((entry) => entry.nodeId === id);
      if (!result || !entries.has(result.path)) throw new TypeError(`XState runtime needs selected seed node "${id}" for "${integration.owner}".`);
      return result;
    };
    const hookPlacement = reference.decisionRecord.find((entry) => entry.id === "ui-hooks" && entry.active)?.value ?? "directory";
    const types = add(node("feature.workflow-state"), "workflow.types.ts", xstateTypesSource(integration.owner));
    const machine = add(node("feature.workflow-state.definition"), "", xstateMachineSource(integration.owner, alias(types)));
    const actorTypes = add(node("feature.workflow-state"), "workflow-actor.types.ts", xstateActorTypesSource(integration.owner, alias(machine)));
    const context = add(node("feature.workflow-state.runtime"), "workflow-context.ts", xstateContextSource(integration.owner, alias(actorTypes)));
    const effect = add(node("feature.workflow-state.effects"), "execute-workflow.ts", xstateEffectSource(integration.owner, alias(types)));
    const uiProvider = add(node("feature.workflow-state.runtime"), "workflow-provider.tsx", xstateActorProviderSource(integration.owner, alias(context), alias(actorTypes)));
    const provider = add(node("feature.composition"), "workflow-scope.tsx", xstateCompositionProviderSource(
      integration.owner, alias(uiProvider), alias(machine), alias(effect), alias(types),
    ));
    const binding = add(node("feature.workflow-state.bindings"), "use-workflow.ts", xstateBindingSource(integration.owner, hookPlacement, alias(context), alias(machine), alias(actorTypes)));
    entrypoints.push(binding);
    featureProviders.push({ owner: integration.owner, path: provider, exportName: "WorkflowProvider" });
    if (selectedExamples.some((entry) => entry.id === "xstate-workflow" && entry.owner === integration.owner)) {
      const panel = add(node("feature.ui-components"), "workflow-panel.tsx", xstatePanelSource(integration.owner, alias(binding)));
      examples.push({ owner: integration.owner, path: panel, exportName: "WorkflowPanel" });
    }
  }
  return { entries: output, featureProviders, examples, entrypoints, tooling: {
    readme: "XState workflows own process state only. Composition injects an infrastructure effect and mounts one actor per feature instance; unmount stops the actor and aborts pending work. START runs an operation, RETRY retries failures and CANCEL leaves the active invocation. Effects receive AbortSignal; XState discards results from stopped invocations. Query retains server data and Zustand retains shared client state. Optional workflow panels can be removed while keeping the runtime. Subscription APIs remain explicit Knip entrypoints.",
  } };
}
