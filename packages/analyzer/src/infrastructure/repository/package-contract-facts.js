import path from "node:path";

import { collectPublicDeclarationFacts } from "#src/infrastructure/repository/package-declaration-facts.js";

/** Resolve declared entries per host; source mapping never substitutes for built artifacts. */
export function collectPackageContractFacts({ root, inventory, resolver } = {}) {
  const entries = [];
  const declarationEntries = [];
  const prerequisites = [];
  const unknown = [];
  const applicationSources = new Map((inventory?.nodes ?? []).filter((node) => node.sourceRoot)
    .map((node) => [node.id, node.sourceRoot]));
  const productionRoots = (inventory?.files ?? []).filter((file) => !file.testOnly &&
    ["application", "business-unit"].includes(file.owner?.kind) &&
    file.path.startsWith(`${applicationSources.get(file.workspaceId)}/`)).flatMap((file) =>
    (file.hosts ?? [file.host]).map((host) => ({ workspaceId: file.workspaceId, owner: file.owner, path: file.path, host })));
  const browserRoots = productionRoots.filter((file) => file.host === "browser");
  const testOnlyPaths = (inventory?.files ?? []).filter((file) => file.testOnly === true).map((file) => file.path);
  const observedPaths = new Set();
  const record = (resolution, node, key, host, stage) => {
    if (resolution.target) observedPaths.add(resolution.target);
    if (resolution.installedManifest) observedPaths.add(resolution.installedManifest);
    const fields = { stage, workspaceId: node.id, entry: key, host, field: resolution.target ?? node.manifestPath };
    if (["missing-artifact", "blocked", "unresolved"].includes(resolution.status)) {
      prerequisites.push({ ...fields, code: resolution.status,
        message: resolution.reason ?? `Public package entry ${key} is ${resolution.status}. Build/install prerequisites explicitly.` });
    } else if (resolution.status === "unknown") {
      unknown.push({ rule: "package-contract-graph", ...fields, reason: resolution.reason ?? "Public entry could not be resolved." });
    }
  };
  for (const node of inventory?.nodes ?? []) {
    const contract = node.packageContract;
    if (node.owner?.kind !== "package" || node.managed !== true || node.packagePolicy?.enabled === false || !contract) continue;
    for (const [key, entry] of Object.entries(contract.entries)) {
      const source = path.posix.join(node.root, entry.source);
      const hosts = entry.capabilities;
      for (const host of hosts) {
        const resolverHost = host === "tooling" ? "node" : host;
        const specifier = `${node.manifest.name}${key === "." ? "" : key.slice(1)}`;
        const resolution = resolver.resolve({ path: `${node.root}/package.json`, specifier, kind: entry.kind === "types" ? "type" : "value", host: resolverHost });
        entries.push({ workspaceId: node.id, key, entry, host, resolverHost, explicitSource: source, ...resolution });
        record(resolution, node, key, host, "package-contract-entries");
        if (["types", "runtime"].includes(entry.kind) && (contract.kind === "contracts" || contract.distribution === "publishable")) {
          const types = resolver.resolve({ path: `${node.root}/package.json`, specifier, kind: "type", host: resolverHost });
          declarationEntries.push({ workspaceId: node.id, key, entry, host, resolverHost, explicitSource: source, ...types });
          record(types, node, key, host, "package-contract-declarations");
        }
      }
    }
  }
  const declarations = collectPublicDeclarationFacts({ root, inventory, declarationEntries });
  return { entries, declarationEntries, declarationEdges: declarations.declarationEdges, typeLeaks: declarations.typeLeaks,
    prerequisites, errors: declarations.errors, unknown: [...unknown, ...declarations.unknown], browserRoots, productionRoots,
    testOnlyPaths, observedPaths: [...new Set([...observedPaths, ...declarations.observedPaths])].sort() };
}
