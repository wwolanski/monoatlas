const EXAMPLE_FILENAMES = Object.freeze({
  contract: "_injected-operation.types.example.ts",
  useCase: "_injected-operation.example.ts",
  adapter: "_in-memory-operation.example.ts",
  composition: "_injected-operation.example.ts",
});

function requiredDirectory(reference, nodeId, description) {
  const node = reference.nodes.find((entry) => entry.nodeId === nodeId);
  if (!node || node.kind !== "directory") {
    throw new TypeError(`Injected-operation example needs the resolved ${description} directory "${nodeId}".`);
  }
  return node;
}

function alias(sourceRoot, targetPath) {
  if (!sourceRoot || !targetPath.startsWith(`${sourceRoot}/`)) {
    throw new TypeError("Injected-operation example files must be inside the resolved source root.");
  }
  return `@/${targetPath.slice(sourceRoot.length + 1).replace(/\.tsx?$/, ".js")}`;
}

/** Resolve the shared injected-operation example placement from one feature reference. */
export function resolveInjectedOperationExamplePaths(reference) {
  const layout = reference.decisionRecord.find((entry) => entry.id === "use-case-organization")?.value ?? "flat";
  const useCaseNodeId = layout === "read-write"
    ? "feature.use-case-organization.read-write.application-write"
    : layout === "flat" ? "feature.use-case-organization.flat.application-use-cases" : null;
  if (!useCaseNodeId) throw new TypeError(`Injected-operation example does not support use-case organization "${layout}".`);

  const useCases = requiredDirectory(reference, useCaseNodeId, "use-case");
  const storage = requiredDirectory(reference, "feature.storage-dir", "infrastructure storage");
  const composition = requiredDirectory(reference, "feature.composition", "composition");
  const sourceRoot = reference.nodes.find((node) => node.role === "source")?.path;
  const ports = reference.nodes.find((node) => node.nodeId === "feature.ports-dir" && node.kind === "directory") ?? null;
  const contractDirectory = ports ?? useCases;
  const paths = {
    contract: `${contractDirectory.path}/${EXAMPLE_FILENAMES.contract}`,
    useCase: `${useCases.path}/${EXAMPLE_FILENAMES.useCase}`,
    adapter: `${storage.path}/${EXAMPLE_FILENAMES.adapter}`,
    composition: `${composition.path}/${EXAMPLE_FILENAMES.composition}`,
  };

  return {
    layout,
    useCaseNodeId,
    useCases,
    storage,
    composition,
    ports,
    contractDirectory,
    contractModule: ports ? "explicit-ports" : "application",
    paths,
    specifiers: Object.fromEntries(Object.entries(paths).map(([key, path]) => [key, alias(sourceRoot, path)])),
  };
}
