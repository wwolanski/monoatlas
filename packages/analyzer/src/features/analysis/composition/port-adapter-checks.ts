import type { PortAdapterGraph, PortAdapterLocation } from "#src/features/architecture/index.js";
import {
  compositionEntriesAt, describePortAdapterBindingFinding, evaluatePortAdapterBindings,
  getDeclaredPortAdapterRelations,
} from "#src/features/architecture/index.js";

export const portBindingRuleId = "BOUNDARY-063";

type Entry = { file: string; export: string };
type Graph = PortAdapterGraph & {
  compositionEntries?: readonly { owner: string; name: string; location: PortAdapterLocation }[];
};
type Finding = { ruleId: string; path: string; line?: number; column?: number; details: string; severity?: "warning" };

export function compositionBindingEntries(references: readonly Parameters<typeof getDeclaredPortAdapterRelations>[0][], entries: unknown): { boundaries: PortAdapterGraph["boundaries"]; entries: Entry[] } {
  const boundaries: PortAdapterGraph["boundaries"] = references.flatMap((reference) => getDeclaredPortAdapterRelations(reference).boundaries);
  const paths = boundaries.filter(({ nodeId }) => nodeId === "feature.composition").map(({ path }) => path);
  return { boundaries, entries: compositionEntriesAt(Array.isArray(entries) ? entries : [], paths) };
}

export function evaluateCompositionEntries(graph: Graph, owner: string | undefined, entries: Entry[]):
  Omit<ReturnType<typeof evaluatePortAdapterBindings>, "findings"> & { findings: Finding[] } {
  const result = evaluatePortAdapterBindings({ graph, owner, entries });
  const findings: Finding[] = result.findings.map((item) => ({ ...item, details: describePortAdapterBindingFinding(item) }));
  const unknownLocations = new Set();
  for (const item of result.unknown) {
    const key = JSON.stringify([item.file, item.line, item.column, item.entry, item.parameter, item.dependency]);
    if (unknownLocations.has(key)) continue;
    unknownLocations.add(key);
    const operation = item.operation?.slice(item.operation.lastIndexOf("#") + 1);
    const binding = item.dependency ? `binding for '${item.dependency}'` : "outbound port binding";
    findings.push({
      ...item, ruleId: portBindingRuleId, path: item.file!, severity: "warning",
      details: `MonoAtlas could not trace the ${binding}${operation ? ` in the call to '${operation}'` : ""} from '${item.entry}'.`,
    });
  }
  return { ...result, findings };
}

export function mergePortGraphs(graphs: readonly (Graph | null | undefined)[]): Graph {
  const all = graphs.filter((value) => value != null);
  const unknown = all.flatMap((graph) => graph.unknown ?? []);
  const status = all.some((graph) => graph.status === "error") ? "error"
    : all.some((graph) => graph.status === "unknown") ? "unknown"
      : all.some((graph) => graph.status === "observed") ? "observed" : "not-run";
  function unique<T>(items: readonly T[], key: (item: T) => string) {
    return [...new Map(items.map(item => [key(item), item])).values()];
  }
  return { apiVersion: "monoatlas.ports-and-adapters/v1", status,
    boundaries: unique(all.flatMap(graph => graph.boundaries ?? []), item => `${item.owner}:${item.nodeId}:${item.path}`),
    symbols: unique(all.flatMap(graph => graph.symbols ?? []), item => item.id),
    relations: unique(all.flatMap(graph => graph.relations ?? []), item => `${item.kind}:${item.source}:${item.target}:${item.location?.file}:${item.location?.line}`),
    portContracts: unique(all.flatMap(graph => graph.portContracts ?? []), item => item.id),
    uses: unique(all.flatMap(graph => graph.uses ?? []), item =>
      `${item.owner}:${item.port}:${item.sourceSymbol ?? ""}:${item.candidateSymbol ?? ""}:${item.site.file}:${item.site.line ?? ""}:${item.site.column ?? ""}:${item.kind}:${item.context}`),
    bindings: unique(all.flatMap(graph => graph.bindings ?? []), item =>
      `${item.owner}:${item.composition}:${item.operation}:${item.parameter}:${item.dependency ?? ""}:${item.location?.file}:${item.location?.line}:${item.location?.column}`),
    compositionEntries: unique(all.flatMap(graph => graph.compositionEntries ?? []), item => `${item.owner}:${item.name}:${item.location?.file}:${item.location?.line}`),
    adapterPoints: unique(all.flatMap(graph => graph.adapterPoints ?? []), item => item.symbolId),
    unknown };
}
