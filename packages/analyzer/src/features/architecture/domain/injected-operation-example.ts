import type { ReferenceArchitecture } from "#src/features/architecture/domain/model.types.js";

type ExampleNode = ReferenceArchitecture["nodes"][number];
interface InjectedPaths {
  layout: string;
  useCaseNodeId: string;
  useCases: ExampleNode;
  storage: ExampleNode;
  adapters: ExampleNode;
  portsAndAdapters: boolean;
  composition: ExampleNode;
  transport: ExampleNode | null;
  httpTransportExportName: string | null;
  ports: ExampleNode | null;
  contractDirectory: ExampleNode;
  contractModule: string;
  paths: {
    httpAdapter?: string;
    httpTransport?: string;
    contract: string;
    useCase: string;
    adapter: string;
    composition: string;
  };
  specifiers: Record<string, string>;
}

const EXAMPLE_FILENAMES = Object.freeze({
  contract: "_injected-operation-port.types.example.ts",
  useCase: "_injected-operation.example.ts",
  adapter: "_in-memory-operation-adapter.example.ts",
  composition: "_injected-operation.example.ts",
});
const LEGACY_EXAMPLE_FILENAMES = Object.freeze({
  contract: "_injected-operation.types.example.ts",
  useCase: "_injected-operation.example.ts",
  adapter: "_in-memory-operation.example.ts",
  composition: "_injected-operation.example.ts",
});

function requiredDirectory(reference: ReferenceArchitecture, nodeId: string | null, description: string) {
  const node = reference.nodes.find((entry) => entry.nodeId === nodeId);
  if (!node || node.kind !== "directory") {
    throw new TypeError(`Injected-operation example needs the resolved ${description} directory "${nodeId}".`);
  }
  return node;
}

function alias(sourceRoot: string | undefined, targetPath: string) {
  if (!sourceRoot || !targetPath.startsWith(`${sourceRoot}/`)) {
    throw new TypeError("Injected-operation example files must be inside the resolved source root.");
  }
  return `@/${targetPath.slice(sourceRoot.length + 1).replace(/\.tsx?$/, ".js")}`;
}

/** Resolve the shared injected-operation example placement from one feature reference. */
export function resolveInjectedOperationExamplePaths(reference: ReferenceArchitecture): InjectedPaths {
  const layout = reference.decisionRecord.find((entry) => entry.id === "use-case-organization")?.value ?? "flat";
  const useCaseNodeId = layout === "read-write"
    ? "feature.use-case-organization.read-write.application-write"
    : layout === "flat" ? "feature.use-case-organization.flat.application-use-cases" : null;
  if (!useCaseNodeId) throw new TypeError(`Injected-operation example does not support use-case organization "${layout}".`);

  const useCases = requiredDirectory(reference, useCaseNodeId, "use-case");
  const storage = requiredDirectory(reference, "feature.storage-dir", "infrastructure storage");
  const portsAndAdapters = reference.extensionRecord.some((entry) => entry.id === "ports-and-adapters" && entry.enabled);
  const adapterLayout = reference.decisionRecord.find((entry) => entry.id === "ports-and-adapters-layout")?.value ?? "flat";
  const directional = portsAndAdapters && adapterLayout === "directional";
  if (!new Set(["flat", "directional"]).has(adapterLayout)) {
    throw new TypeError(`Injected-operation example does not support ports-and-adapters layout "${adapterLayout}".`);
  }
  const adapters = portsAndAdapters
    ? requiredDirectory(reference, directional ? "feature.adapters-out-dir" : "feature.adapters-dir", "outbound adapters")
    : storage;
  const composition = requiredDirectory(reference, "feature.composition", "composition");
  const sourceRoot = reference.nodes.find((node) => node.role === "source")?.path;
  const portsNodeId = directional ? "feature.ports-out-dir" : "feature.ports-dir";
  const ports = portsAndAdapters
    ? reference.nodes.find((node) => node.nodeId === portsNodeId && node.kind === "directory") ?? null
    : null;
  const contractDirectory = ports ?? useCases;
  const backendIntegrationEnabled = reference.extensionRecord.some((entry) => entry.id === "backend-integration" && entry.enabled);
  const httpClient = reference.decisionRecord.find((entry) => entry.id === "http-client" && entry.active)?.value ?? "shared";
  const transportNodeId = httpClient === "shared" ? "transport.shared-http"
    : httpClient === "feature" ? "feature.http-client.feature.infrastructure-http" : null;
  if (portsAndAdapters && backendIntegrationEnabled && !transportNodeId) {
    throw new TypeError(`Injected-operation example does not support HTTP client choice "${httpClient}".`);
  }
  const transport = portsAndAdapters && backendIntegrationEnabled
    ? requiredDirectory(reference, transportNodeId, "HTTP transport") : null;
  const filenames = portsAndAdapters ? EXAMPLE_FILENAMES : LEGACY_EXAMPLE_FILENAMES;
  const paths = {
    contract: `${contractDirectory.path}/${filenames.contract}`,
    useCase: `${useCases.path}/${filenames.useCase}`,
    adapter: `${adapters.path}/${filenames.adapter}`,
    composition: `${composition.path}/${filenames.composition}`,
    ...(transport ? {
      httpAdapter: `${adapters.path}/_http-operation-adapter.example.ts`,
      httpTransport: `${transport.path}/_injected-operation-http.example.ts`,
    } : {}),
  };
  const httpTransportExportName = transport ? "requestOperation" : null;

  return {
    layout,
    useCaseNodeId,
    useCases,
    storage,
    adapters,
    portsAndAdapters,
    composition,
    transport,
    httpTransportExportName,
    ports,
    contractDirectory,
    contractModule: ports ? "ports-and-adapters" : "application",
    paths,
    specifiers: Object.fromEntries(Object.entries(paths).map(([key, path]) => [key, alias(sourceRoot, path)])),
  };
}
