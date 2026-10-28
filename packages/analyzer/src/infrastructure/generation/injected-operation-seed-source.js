import { exampleNodeId, exampleSourceMetadata } from "#src/infrastructure/generation/seed-source-metadata.js";
import { renderSeedTemplate } from "#src/infrastructure/generation/seed-template.js";
import { resolveInjectedOperationExamplePaths } from "#src/domain/architecture/injected-operation-example.js";

const EXAMPLE_ID = "injected-operation";

/** Render a generic injected operation against the feature's resolved use-case and optional ports boundaries. */
export function createInjectedOperationSeedSource(references, sourceEntries, selectedExamples = [], excludedNodes = []) {
  const occupied = new Set(sourceEntries.map((entry) => entry.path));
  const output = [];

  for (const reference of references) {
    const feature = reference.nodes.find((node) => node.role === "feature");
    if (!feature) continue;
    const example = selectedExamples.find((entry) => entry.id === EXAMPLE_ID && entry.owner === feature.owner);
    if (!example) continue;

    const resolved = resolveInjectedOperationExamplePaths(reference);
    if (excludedNodes.some((entry) => entry.owner === feature.owner && entry.nodeId === resolved.useCaseNodeId)) {
      throw new TypeError(`Injected-operation example requires its selected use-case directory "${resolved.useCaseNodeId}".`);
    }

    const { contractDirectory, useCases, storage, composition, contractModule, paths, specifiers } = resolved;

    const add = (node, path, filename, templateId, values, module, role) => {
      const previous = sourceEntries.find((entry) => entry.path === path);
      if (occupied.has(path) && !(previous?.contentKind === "example" && previous.exampleSet === example.id)) {
        throw new TypeError(`Injected-operation example conflicts with a selected seed file: ${path}.`);
      }
      const artifact = filename.replaceAll("/", "-");
      const entry = {
        ...node,
        ...(previous ?? {}),
        path,
        nodeId: previous?.nodeId ?? exampleNodeId(node.nodeId, example.id, artifact),
        owner: example.owner,
        module,
        role,
        kind: "file",
        technical: false,
        content: renderSeedTemplate(templateId, { ...node, templateVersion: 1 }, values),
        ...exampleSourceMetadata(example),
        open: false,
        allowFiles: false,
        templateId,
        templateVersion: 1,
      };
      occupied.add(path);
      output.push(entry);
      return entry;
    };

    add(contractDirectory, paths.contract, "injected-operation.types.ts",
      "seed.example.injected-operation.contract", {}, contractModule, "application");
    add(useCases, paths.useCase, "injected-operation.ts", "seed.example.injected-operation.use-case",
      { contractSpecifier: specifiers.contract }, "application", "application");
    add(storage, paths.adapter, "in-memory-operation.ts", "seed.example.injected-operation.memory-adapter",
      { contractSpecifier: specifiers.contract }, storage.module, "infrastructure");
    add(composition, paths.composition, "_injected-operation.example.ts", "seed.example.injected-operation.composition",
      { useCaseSpecifier: specifiers.useCase, adapterSpecifier: specifiers.adapter }, "composition", "composition");
  }

  return { entries: output };
}
