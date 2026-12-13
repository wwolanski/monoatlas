import type { ReferenceArchitecture, SeedSelection } from "#src/features/architecture/index.js";
import { resolveInjectedOperationExamplePaths } from "#src/features/architecture/index.js";
import type { Example, SeedNode, SourceEntry } from "#src/features/seed/infrastructure/generation/generation-model.js";
import { exampleNodeId, exampleSourceMetadata } from "#src/features/seed/infrastructure/generation/seed-source-metadata.js";
import { renderSeedTemplate } from "#src/features/seed/infrastructure/generation/seed-template.js";

const EXAMPLE_ID = "injected-operation";

/** Render a generic injected operation against the feature's resolved use-case and optional ports boundaries. */
export function createInjectedOperationSeedSource(
  references: readonly ReferenceArchitecture[], sourceEntries: readonly SourceEntry[],
  selectedExamples: readonly Example[] = [], excludedNodes: SeedSelection["excluded"] = [],
): { entries: SourceEntry[]; } {
  const occupied = new Set(sourceEntries.map((entry) => entry.path));
  const output: SourceEntry[] = [];
  const generatedTransportEntries = new Map<string, SourceEntry & { provenance: SourceEntry["provenance"] }>();

  for (const reference of references) {
    const feature = reference.nodes.find((node) => node.role === "feature");
    if (!feature) continue;
    const example = selectedExamples.find((entry) => entry.id === EXAMPLE_ID && entry.owner === feature.owner);
    if (!example) continue;

    const resolved = resolveInjectedOperationExamplePaths(reference);
    if (excludedNodes.some((entry) => entry.owner === feature.owner && entry.nodeId === resolved.useCaseNodeId)) {
      throw new TypeError(`Injected-operation example requires its selected use-case directory "${resolved.useCaseNodeId}".`);
    }

    const { contractDirectory, useCases, adapters, composition, transport, contractModule, paths, specifiers, portsAndAdapters } = resolved;

    const add = (node: SeedNode, path: string, filename: string, templateId: string, values: Record<string,string>, module: string | undefined, role: string) => {
      const previous = sourceEntries.find((entry) => entry.path === path);
      if (occupied.has(path) && !(previous?.contentKind === "example" && previous.exampleSet === example.id)) {
        throw new TypeError(`Injected-operation example conflicts with a selected seed file: ${path}.`);
      }
      const artifact = filename.replaceAll("/", "-");
      const entry: SourceEntry = {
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
    const adapterNode = reference.nodes.find((node) => node.path === adapters.path && node.kind === "directory") ?? adapters;
    add(adapterNode, paths.adapter, "in-memory-operation.ts", "seed.example.injected-operation.memory-adapter",
      { contractSpecifier: specifiers.contract }, portsAndAdapters ? "ports-and-adapters" : adapters.module, "infrastructure");
    const backendIntegrationEnabled = reference.extensionRecord.some((entry) => entry.id === "backend-integration" && entry.enabled);
    if (portsAndAdapters && backendIntegrationEnabled) {
      if (!transport || !paths.httpTransport || !specifiers.httpTransport) {
        throw new TypeError("The selected HTTP example needs a resolved technical HTTP transport boundary.");
      }
      const previousTransport = generatedTransportEntries.get(paths.httpTransport);
      if (previousTransport) {
        const provenance = exampleSourceMetadata(example).provenance[0];
        if (!previousTransport.provenance.some((item) => item.id === provenance.id && item.owner === provenance.owner)) {
          previousTransport.provenance = [...previousTransport.provenance, provenance];
        }
      } else {
        if (occupied.has(paths.httpTransport)) throw new TypeError(`Injected-operation transport conflicts with a selected seed file: ${paths.httpTransport}.`);
        const exampleMetadata = exampleSourceMetadata(example);
        const transportEntry: SourceEntry = {
          ...transport,
          path: paths.httpTransport,
          nodeId: `${transport.nodeId}.injected-operation-http`,
          owner: transport.owner,
          module: "transport",
          role: "infrastructure",
          kind: "file",
          technical: true,
          content: renderSeedTemplate("seed.runtime.injected-operation-http-transport", { templateVersion: 1 }),
          ...exampleMetadata,
          contentKind: "example",
          required: false,
          presence: "optional",
          templateId: "seed.runtime.injected-operation-http-transport",
          templateVersion: 1,
          open: false,
          allowFiles: false,
        };
        output.push(transportEntry);
        occupied.add(paths.httpTransport);
        generatedTransportEntries.set(paths.httpTransport, transportEntry);
      }
      add(adapterNode, paths.httpAdapter!, "http-operation.ts", "seed.example.injected-operation.http-adapter",
        { contractSpecifier: specifiers.contract, transportSpecifier: specifiers.httpTransport }, "ports-and-adapters", "infrastructure");
    }
    add(composition, paths.composition, "_injected-operation.example.ts", "seed.example.injected-operation.composition",
      {
        contractSpecifier: specifiers.contract,
        useCaseSpecifier: specifiers.useCase,
        adapterSpecifier: specifiers.adapter,
        httpAdapterImport: specifiers.httpAdapter
          ? `import { createHttpOperationAdapter } from "${specifiers.httpAdapter}";\n`
          : "",
        httpAdapterComposition: specifiers.httpAdapter
          ? `\nexport async function runHttpInjectedOperation(request?: typeof fetch): Promise<void> {\n  const adapter = createHttpOperationAdapter(request);\n  await runInjectedOperation(adapter, { key: "example", value: "injected operation" });\n}\n`
          : "",
      }, "composition", "composition");
  }

  return { entries: output };
}
