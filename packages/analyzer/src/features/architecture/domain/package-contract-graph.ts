import type { ArchitectureElement } from "#src/features/architecture/domain/architecture-elements.js";
import { resolveExternalPackageContract } from "#src/features/architecture/domain/external-package-contract.js";
import { recognizedContractTypeProviders } from "#src/features/architecture/domain/package-contract.js";
import type { RepositoryModelConfig } from "#src/features/architecture/domain/repository-model.js";

interface ObservedEntry { source: string; capabilities: readonly string[]; kind: string }
interface ObservedContract { kind: string; distribution: string; entries: Readonly<Record<string, ObservedEntry>> }
interface ContractOwner {
  capabilities?: readonly string[];
  packageContract?: ObservedContract | null;
  contract?: ObservedContract | null;
  packagePolicy?: { enabled?: boolean } | null;
  policy?: { enabled?: boolean } | null;
}
interface Owner { kind?: string; packageId?: string; applicationId?: string; workspaceId?: string }
export interface ContractNode extends ContractOwner {
  id: string;
  root?: string;
  owner?: Owner | null;
  managed?: boolean;
  manifest?: { name?: string; exports?: unknown; devDependencies?: object; dependencies?: object; peerDependencies?: object; optionalDependencies?: object } | null;
  manifestPath?: string | null;
}
interface Site { path?: string | null; line?: number; column?: number; conditions?: readonly string[] }
export interface ContractEdge extends Site {
  path: string; specifier?: string; status: string; fromWorkspaceId?: string; toWorkspaceId?: string | null;
  sourceTarget?: string | null; target?: string | null; packageName?: string | null; host?: string;
  testOnly?: boolean; asset?: boolean; runtime?: string; runtimeReason?: string; reason?: string; installedVersion?: string | null;
}
interface Step extends Site { specifier?: string; target?: string | null; externalContract?: object }
interface EntryFact {
  workspaceId: string; key: string; host: string; resolverHost?: string; status: string; reason?: string;
  sourceTarget?: string | null; target?: string | null; explicitSource?: string | null;
  entry?: { sourceTarget?: string | null; source?: string };
}
interface Root { workspaceId: string; path: string; owner?: Owner | null; host?: string }
interface PublicExport { workspaceId: string; key: string; manifestKey?: string; firstProductionImport?: ContractEdge }
interface Finding extends Site {
  ruleId: string; path: string; details: string; chain?: readonly Step[]; packageName?: string; exportKey?: string;
}
interface UnknownFact {
  rule: string; workspaceId: string; host?: string; reason: string; path?: string; owner?: Owner | null;
  chain?: Step[]; entry?: string; exportKey?: string;
}
export interface ContractGraph {
  nodes: readonly ContractNode[];
  edges: readonly ContractEdge[];
  externalPackages?: RepositoryModelConfig["externalPackages"];
  packageContractFacts?: {
    entries?: readonly EntryFact[];
    declarationEntries?: readonly EntryFact[];
    publicExports?: readonly PublicExport[];
    testOnlyPaths?: readonly string[];
    browserRoots?: readonly Root[];
    productionRoots?: readonly (Root & { host: string })[];
    typeLeaks?: readonly (Site & { workspaceId: string; host: string; packageName: string; symbol: string })[];
    declarationEdges?: readonly (Site & { surfaceWorkspaceId: string; workspaceId: string; host: string; packageName?: string;
      specifier?: string; chain?: Step[]; status?: string; kind?: string })[];
    findings?: readonly Finding[];
    unknown?: readonly UnknownFact[];
  };
}
interface Walk {
  root: string; workspaceId: string; owner?: Owner | null; host: string; graph: ContractGraph;
  nodes: Map<string, ContractNode>; edgesByHost: ReturnType<typeof runtimeEdgesByHost<ContractEdge>>; testOnlyPaths: Set<string>;
  stopAt: (edge: ContractEdge, target: ContractNode) => boolean | string; ruleId: string;
}
const RULES = Object.freeze({
  browserNode: "BOUNDARY-045",
  productionTooling: "BOUNDARY-046",
  contractTypeLeak: "API-007",
  publishedTypesDependency: "DEPS-016",
  publicExportContract: "API-015",
});

const object = (value: unknown): value is object => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const packageName = (specifier: unknown) => typeof specifier === "string"
  ? specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0]
  : null;
const contractTypeProviders = new Set(recognizedContractTypeProviders);

export function packageContractRuleIds(pkg?: ContractOwner | null): string[] {
  const contract = pkg?.packageContract ?? pkg?.contract ?? null;
  if ((pkg?.packagePolicy ?? pkg?.policy)?.enabled === false) return [];
  const entries = object(contract) ? Object.values(contract.entries ?? {}) : [];
  const runtimeEntries = entries.filter((entry) => entry?.kind === "runtime");
  return contractChecks({
    exported: entries.length > 0,
    browser: runtimeEntries.some((entry) => entry?.capabilities?.includes("browser")),
    production: runtimeEntries.length > 0,
    publicTypes: contract?.kind === "contracts" && entries.some((entry) => ["types", "runtime"].includes(entry?.kind)),
    published: contract?.distribution === "publishable" && entries.some((entry) => ["types", "runtime"].includes(entry?.kind)),
  }).map(({ ruleId }) => ruleId);
}

interface ContractFacts {
  exported: boolean;
  browser: boolean;
  production: boolean;
  publicTypes: boolean;
  published: boolean;
}

/** All possible subjects when no observations have been supplied. */
export function contractChecks(facts?: ContractFacts): { ruleId: string; element: ArchitectureElement }[] {
  const checks = [
    { ruleId: RULES.publicExportContract, element: "packageContract", active: facts?.exported },
    { ruleId: RULES.browserNode, element: "browserEntry", active: facts?.browser },
    { ruleId: "BOUNDARY-010", element: "workspace", active: facts?.production },
    { ruleId: RULES.productionTooling, element: "workspace", active: facts?.production },
    { ruleId: RULES.contractTypeLeak, element: "packageContract", active: facts?.publicTypes },
    { ruleId: RULES.publishedTypesDependency, element: "packageContract", active: facts?.published },
  ] as const satisfies readonly { ruleId: string; element: ArchitectureElement; active: boolean | undefined }[];
  return checks.filter(({ active }) => active !== false);
}

function finding(ruleId: string, edge: Site, details: string, chain: Step[] = []): Finding {
  return {
    ruleId,
    path: text(edge?.path) ? edge.path : "",
    ...(Number.isInteger(edge?.line) ? { line: edge.line } : {}),
    ...(Number.isInteger(edge?.column) ? { column: edge.column } : {}),
    details,
    ...(chain.length ? { chain } : {}),
    ...(edge?.conditions ? { conditions: edge.conditions } : {}),
  };
}

function entryFacts(graph: ContractGraph) {
  return graph.packageContractFacts?.entries ?? [];
}

function sourceFor(entry: EntryFact) {
  return entry?.sourceTarget ?? entry?.target ?? entry?.explicitSource ?? entry?.entry?.sourceTarget ?? entry?.entry?.source ?? null;
}

function contractOf(node: ContractOwner) {
  return node?.packageContract ?? node?.contract ?? null;
}

function packageKeyForEdge(edge: ContractEdge, packageName?: string) {
  if (!packageName || edge.packageName && edge.packageName !== packageName || typeof edge.specifier !== "string") return null;
  if (edge.specifier === packageName) return ".";
  return edge.specifier.startsWith(`${packageName}/`) ? `.${edge.specifier.slice(packageName.length)}` : null;
}

function evaluatePublicExportCatalog(graph: ContractGraph, nodes: Map<string, ContractNode>) {
  const findings: Finding[] = [];
  const facts = graph.packageContractFacts?.publicExports ?? [];
  for (const node of nodes.values()) {
    if (node.owner?.kind !== "package" || node.managed !== true || (node.packagePolicy ?? node.policy)?.enabled === false) continue;
    const contract = contractOf(node);
    if (!object(contract?.entries) || Object.keys(contract.entries).length === 0 || !object(node.manifest)) continue;
    const packageName = node.manifest.name;
    const imports = graph.edges.filter((edge) => object(edge) && edge.fromWorkspaceId !== node.id && text(packageName))
      .map((edge) => ({ edge, key: packageKeyForEdge(edge, packageName) }))
      .filter(({ key }) => key !== null)
      .sort((left, right) => left.edge.path.localeCompare(right.edge.path) || (left.edge.line ?? 0) - (right.edge.line ?? 0));
    const publicKeys = new Map<string, PublicExport>();
    for (const item of facts.filter((fact) => fact.workspaceId === node.id && text(fact.key))) {
      if (!publicKeys.has(item.key)) publicKeys.set(item.key, item);
    }
    for (const { edge, key } of imports) {
      const item = key === null ? undefined : publicKeys.get(key);
      if (item && edge.testOnly !== true && !item.firstProductionImport) {
        publicKeys.set(item.key, { ...item, firstProductionImport: edge });
      }
    }

    for (const [exportKey, publicExport] of publicKeys) {
      if (Object.hasOwn(contract.entries, exportKey)) continue;
      const firstImport = publicExport.firstProductionImport;
      const importEvidence = firstImport && firstImport.testOnly !== true ? [{ path: firstImport.path, line: firstImport.line,
        specifier: firstImport.specifier, target: firstImport.target }] : [];
      const consumerText = firstImport && importEvidence.length ? ` First production import: ${firstImport.path}${firstImport.line ? `:${firstImport.line}` : ""}.` : "";
      findings.push({ ...finding(RULES.publicExportContract, { path: node.manifestPath },
        `Package "${packageName ?? node.id}" publishes "${exportKey}" without a matching package contract entry.${consumerText}`,
        importEvidence), packageName: packageName ?? node.id, exportKey });
    }
  }
  return findings;
}

function entryForTarget(node: ContractNode, edge: ContractEdge, graph: ContractGraph): [string, ObservedEntry] | null {
  const contract = contractOf(node);
  if (!contract || !object(contract.entries)) return null;
  const target = edge.sourceTarget ?? edge.target;
  const name = packageName(edge.packageName ?? edge.specifier);
  const specifier = edge.specifier;
  const subpathKey = name && typeof specifier === "string" && (specifier === name || specifier.startsWith(`${name}/`))
    ? (specifier === name ? "." : `.${specifier.slice(name.length)}`) : null;
  if (subpathKey && contract.entries[subpathKey]) return [subpathKey, contract.entries[subpathKey]];
  const selected = (graph.packageContractFacts?.entries ?? []).filter((fact) => fact.workspaceId === node.id &&
    (fact.sourceTarget === target || fact.target === target));
  if (selected.length === 1 && contract.entries[selected[0].key]) return [selected[0].key, contract.entries[selected[0].key]];
  const candidates = Object.entries(contract.entries).filter(([, entry]) => {
    const source = typeof entry?.source === "string" ? `${node.root === "." ? "" : `${node.root}/`}${entry.source}` : null;
    return source && (source === target || source === edge.sourceTarget);
  });
  return candidates.length === 1 ? candidates[0] : null;
}

interface RuntimeLink {
  path?: string | null;
  host?: string | null;
  runtime?: string;
  testOnly?: boolean;
  toolingConfig?: boolean;
  sourceTarget?: string | null;
  target?: string | null;
  status: string;
  asset?: boolean;
}

function runtimeEdgesByHost<T extends RuntimeLink>(edges: readonly T[]) {
  const byHost = new Map<string | undefined, Map<string, T[]>>();
  for (const edge of edges) {
    if (!object(edge) || !edge.path || edge.testOnly === true || edge.runtime !== "value") continue;
    const bySource = byHost.get(edge.host ?? undefined) ?? new Map<string, T[]>();
    byHost.set(edge.host ?? undefined, bySource);
    const links = bySource.get(edge.path) ?? [];
    links.push(edge);
    bySource.set(edge.path, links);
  }
  return byHost;
}

/** Index browser value edges once, then follow each application's own roots.
 * An erased import cannot bring a package into a browser environment. */
export function browserValueClosure(edges: readonly RuntimeLink[]) {
  const links = runtimeEdgesByHost(edges).get("browser");
  return (roots: readonly string[], packages: ReadonlySet<string>): { paths: Set<string>; gaps: Set<string> } => {
    const paths = new Set(roots);
    const gaps = new Set<string>();
    for (const source of paths) {
      for (const edge of links?.get(source) ?? []) {
        if (edge.asset || edge.toolingConfig) continue;
        const target = edge.sourceTarget ?? edge.target;
        if (edge.status === "resolved" && target && packages.has(target)) paths.add(target);
        if (["unknown", "unresolved", "blocked", "missing-artifact"].includes(edge.status)) gaps.add(source);
      }
    }
    return { paths, gaps };
  };
}

function graphWalk({ root, workspaceId, owner, host, graph, nodes, edgesByHost, testOnlyPaths, stopAt, ruleId }: Walk) {
  const edgesBySource = edgesByHost.get(host);
  const queue: { path: string; chain: Step[] }[] = [{ path: root, chain: [] }];
  const visited = new Set();
  const findings: Finding[] = [];
  const unknown: UnknownFact[] = [];
  while (queue.length) {
    const current = queue.shift();
    if (!current) break;
    if (visited.has(current.path)) continue;
    visited.add(current.path);
    for (const edge of edgesBySource?.get(current.path) ?? []) {
      const step: Step = { path: edge.path, specifier: edge.specifier, target: edge.target, conditions: edge.conditions ?? [] };
      const chain = [...current.chain, step];
      if (["unknown", "unresolved", "blocked", "missing-artifact"].includes(edge.status) || edge.runtime === "unknown") {
        unknown.push({ rule: ruleId, workspaceId, owner, host, path: edge.path, chain,
          reason: edge.reason ?? edge.runtimeReason ?? `The dependency edge is ${edge.status ?? "unresolved"}.` });
        continue;
      }
      if (edge.status === "builtin") {
        if (ruleId === RULES.browserNode) findings.push(finding(ruleId, edge,
          `Browser value graph reaches Node builtin "${edge.target ?? edge.specifier}". Move this dependency behind a Node-only entry or remove it from the browser graph.`, chain));
        continue;
      }
      if (edge.status !== "resolved" && edge.status !== "missing-artifact") continue;
      // Explicit bundler asset imports observe a file, without executing its source.
      if (edge.asset === true) continue;
      const targetNode = edge.toWorkspaceId == null ? undefined : nodes.get(edge.toWorkspaceId);
      if (!targetNode && text(edge.packageName)) {
        const external = resolveExternalPackageContract(graph.externalPackages, { ...edge, specifier: edge.specifier ?? "" });
        if (external.status !== "declared") {
          unknown.push({ rule: ruleId, workspaceId, owner, host, path: edge.path, chain, reason: external.reason });
          continue;
        }
        step.externalContract = external.provenance;
        const externalRule = ruleId === RULES.browserNode && external.entry.capabilities.includes("node") && !external.entry.capabilities.includes("browser")
          ? RULES.browserNode : ruleId === RULES.productionTooling && external.entry.kind === "tooling" ? RULES.productionTooling
            : ruleId === RULES.productionTooling && external.entry.kind === "test-support" ? "BOUNDARY-010" : null;
        if (externalRule) findings.push(finding(externalRule, edge,
          externalRule === RULES.browserNode
            ? `Browser value graph reaches external package "${external.name}" through a declared Node-only entry. Add a browser-capable target entry or remove the value dependency.`
            : externalRule === "BOUNDARY-010"
              ? `Production code reaches declared external test-support entry "${edge.specifier}". Keep test support outside the production dependency graph.`
              : `Production runtime reaches declared external tooling entry "${edge.specifier}". Move the dependency to a tooling entry.`, chain));
        continue;
      }
      const targetPath = edge.sourceTarget ?? edge.target;
      const boundaryRule = ruleId === RULES.productionTooling && targetPath && testOnlyPaths.has(targetPath)
        ? "BOUNDARY-010" : targetNode && stopAt(edge, targetNode);
      if (boundaryRule) {
        const targetName = targetNode?.manifest?.name ?? targetNode?.owner?.packageId ?? targetNode?.id ?? targetPath;
        const resolvedRuleId = typeof boundaryRule === "string" ? boundaryRule : ruleId;
        findings.push(finding(resolvedRuleId, edge, resolvedRuleId === RULES.browserNode
          ? `Browser value graph reaches package "${targetName}" through a Node-only entry. Add a browser-capable target entry or remove the value dependency.`
          : resolvedRuleId === "BOUNDARY-010"
            ? `Production code reaches test-only target "${targetName}". Move shared production code to a production module and keep tests and fixtures out of the production dependency graph.`
          : `Production runtime reaches tooling entry "${targetName}". Move the dependency to an explicit tooling entry.`, chain));
        continue;
      }
      const target = targetPath;
      if (text(target) && !target.startsWith("/")) queue.push({ path: target, chain });
    }
  }
  return { findings, unknown };
}

/** Pure evaluation of declared package contracts against already observed graph facts. */
export function evaluatePackageContractGraph(graph: ContractGraph): { findings: Finding[]; unknown: UnknownFact[]; } {
  if (!object(graph) || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) return { findings: [], unknown: [] };
  const observed: readonly ContractNode[] = graph.nodes;
  const nodes = new Map(observed.filter((node) => object(node) && text(node.id)).map((node) => [node.id, node]));
  const findings: Finding[] = [];
  const unknown = [...(graph.packageContractFacts?.unknown ?? [])];
  const facts = entryFacts(graph);
  const factByOwnerEntry = new Map(facts.map((fact) => [`${fact.workspaceId}\0${fact.key}\0${fact.host}`, fact]));
  const traversal = { graph, nodes, edgesByHost: runtimeEdgesByHost(graph.edges),
    testOnlyPaths: new Set(graph.packageContractFacts?.testOnlyPaths ?? []) };
  findings.push(...evaluatePublicExportCatalog(graph, nodes));

  const browserRoots = graph.packageContractFacts?.browserRoots ?? [];
  const seenBrowserRoots = new Set();
  for (const root of browserRoots) {
    const key = `${root.workspaceId}\0${root.path}`;
    if (seenBrowserRoots.has(key)) continue;
    seenBrowserRoots.add(key);
    const result = graphWalk({ ...traversal, root: root.path, workspaceId: root.workspaceId, owner: root.owner, host: "browser",
      ruleId: RULES.browserNode,
      stopAt: (edge, target) => {
        const entry = target && entryForTarget(target, edge, graph)?.[1];
        const capabilities = entry?.capabilities ?? target?.capabilities;
        return Array.isArray(capabilities) && capabilities.includes("node") && !capabilities.includes("browser");
      } });
    findings.push(...result.findings);
    unknown.push(...result.unknown);
  }

  for (const root of graph.packageContractFacts?.productionRoots ?? []) {
    const result = graphWalk({ ...traversal, root: root.path, workspaceId: root.workspaceId, owner: root.owner, host: root.host,
      ruleId: RULES.productionTooling,
      stopAt: (edge, target) => {
        const kind = target && entryForTarget(target, edge, graph)?.[1]?.kind;
        return kind === "tooling" ? RULES.productionTooling : kind === "test-support" ? "BOUNDARY-010" : false;
      } });
    findings.push(...result.findings.filter((item) => [RULES.productionTooling, "BOUNDARY-010"].includes(item.ruleId)));
    unknown.push(...result.unknown);
  }

  for (const node of nodes.values()) {
    if (node.owner?.kind !== "package" || node.managed !== true || (node.packagePolicy ?? node.policy)?.enabled === false) continue;
    const contract = contractOf(node);
    if (!object(contract)) continue;
    const entries = object(contract.entries) ? Object.entries(contract.entries) : [];
    for (const [key, entry] of entries) {
      for (const host of entry.capabilities ?? []) {
        if (!['browser', 'node', 'tooling'].includes(host)) continue;
        const fact = factByOwnerEntry.get(`${node.id}\0${key}\0${host}`);
        if (!fact) {
          unknown.push({ rule: "package-contract-graph", workspaceId: node.id, entry: key, host, reason: "The declared public entry was not resolved by the package-contract adapter." });
          continue;
        }
        if (fact.status === "unknown" || fact.status === "unresolved" || fact.status === "blocked") {
          unknown.push({ rule: "package-contract-graph", workspaceId: node.id, entry: key, host, reason: fact.reason ?? `Public entry resolution is ${fact.status}.` });
          continue;
        }
        if (fact.status === "missing-artifact") continue; // A prerequisite, not a source-level rule violation.
        const root = sourceFor(fact);
        if (!text(root)) continue;
        const graphHost = fact.resolverHost ?? (host === "tooling" ? "node" : host);
        if (host === "browser" && entry.kind === "runtime") {
          const result = graphWalk({ ...traversal, root, workspaceId: node.id, owner: node.owner, host: graphHost,
            ruleId: RULES.browserNode,
            stopAt: (edge, target) => {
              if (!target) {
                unknown.push({ rule: RULES.browserNode, workspaceId: node.id, owner: node.owner, host: graphHost, path: edge.path,
                  reason: "External package capability is not declared in the workspace graph." });
                return false;
              }
              const targetEntry = entryForTarget(target, edge, graph)?.[1];
              const capabilities = targetEntry?.capabilities ?? target.capabilities;
              return Array.isArray(capabilities) && capabilities.includes("node") && !capabilities.includes("browser");
            } });
          findings.push(...result.findings.filter((item) => item.ruleId === RULES.browserNode));
          unknown.push(...result.unknown);
        }
        if (entry.kind === "runtime") {
          const result = graphWalk({ ...traversal, root, workspaceId: node.id, owner: node.owner, host: graphHost,
            ruleId: RULES.productionTooling,
            stopAt: (edge, target) => {
              const kind = target && entryForTarget(target, edge, graph)?.[1]?.kind;
              return kind === "tooling" ? RULES.productionTooling : kind === "test-support" ? "BOUNDARY-010" : false;
            } });
          findings.push(...result.findings.filter((item) => [RULES.productionTooling, "BOUNDARY-010"].includes(item.ruleId)));
          unknown.push(...result.unknown);
        }
        if (contract.kind === "contracts" && ["types", "runtime"].includes(entry.kind)) {
          for (const leak of graph.packageContractFacts?.typeLeaks ?? []) {
            if (leak.workspaceId !== node.id || leak.host !== host || !contractTypeProviders.has(leak.packageName)) continue;
            findings.push(finding(RULES.contractTypeLeak, leak,
              `Public contract type exposes recognized framework or ORM package "${leak.packageName}" through ${leak.symbol}. Use a framework-neutral data contract.`));
          }
        }
        if (contract.distribution === "publishable" && ["types", "runtime"].includes(entry.kind)) {
          for (const edge of graph.packageContractFacts?.declarationEdges ?? []) {
            if (edge.surfaceWorkspaceId !== node.id || edge.host !== host) continue;
            const dependency = edge.packageName ?? packageName(edge.specifier);
            if (!dependency || dependency.startsWith(".") || dependency.startsWith("#")) continue;
            const importingNode = nodes.get(edge.workspaceId);
            if (!importingNode) continue;
            const production = (["dependencies", "peerDependencies", "optionalDependencies"] as const).some((section) => Object.hasOwn(importingNode.manifest?.[section] ?? {}, dependency));
            if (production) continue;
            findings.push(finding(RULES.publishedTypesDependency, edge,
              `Published public declaration depends on "${dependency}", which is missing from dependencies, peerDependencies, and optionalDependencies in the declaration's owning workspace. Declare it in one of those sections.`, edge.chain ?? []));
          }
        }
      }
    }
  }
  findings.push(...(graph.packageContractFacts?.findings ?? []));
  return { findings, unknown: [...new Map(unknown.map((item) => [JSON.stringify(item), item])).values()] };
}
