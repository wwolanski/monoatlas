import { compositionEntriesAt, describePortAdapterBindingFinding, evaluatePortAdapterBindings } from "#src/features/architecture/domain/port-adapter-bindings.js";
import { getDeclaredPortAdapterRelations } from "#src/features/architecture/domain/port-adapter-relations.js";

export const portBindingRuleId = "BOUNDARY-063";

export function compositionBindingEntries(references, entries) {
  const boundaries = references.flatMap((reference) => getDeclaredPortAdapterRelations(reference).boundaries);
  const paths = boundaries.filter(({ nodeId }) => nodeId === "feature.composition").map(({ path }) => path);
  return { boundaries, entries: compositionEntriesAt(entries, paths) };
}

export function evaluateCompositionEntries(graph, owner, entries) {
  const result = evaluatePortAdapterBindings({ graph, owner, entries });
  const findings = result.findings.map((item) => ({ ...item, details: describePortAdapterBindingFinding(item) }));
  const unknownLocations = new Set();
  for (const item of result.unknown) {
    const key = JSON.stringify([item.file, item.line, item.column, item.entry, item.parameter, item.dependency]);
    if (unknownLocations.has(key)) continue;
    unknownLocations.add(key);
    const operation = item.operation?.slice(item.operation.lastIndexOf("#") + 1);
    const binding = item.dependency ? `binding for '${item.dependency}'` : "outbound port binding";
    findings.push({
      ...item, ruleId: portBindingRuleId, path: item.file, severity: "warning",
      details: `MonoAtlas could not trace the ${binding}${operation ? ` in the call to '${operation}'` : ""} from '${item.entry}'.`,
    });
  }
  return { ...result, findings };
}

export function mergePortGraphs(graphs) {
  const all = graphs.filter(Boolean);
  const unknown = all.flatMap((graph) => graph.unknown ?? []);
  const status = all.some((graph) => graph.status === "error") ? "error"
    : all.some((graph) => graph.status === "unknown") ? "unknown"
      : all.some((graph) => graph.status === "observed") ? "observed" : "not-run";
  const unique = (key) => [...new Map(all.flatMap((graph) => graph[key] ?? []).map((item) => [
    key === "symbols" ? item.id : key === "relations" ? `${item.kind}:${item.source}:${item.target}:${item.location?.file}:${item.location?.line}`
      : key === "adapterPoints" ? item.symbolId : key === "bindings"
        ? `${item.owner}:${item.composition}:${item.operation}:${item.parameter}:${item.dependency ?? ""}:${item.location?.file}:${item.location?.line}:${item.location?.column}`
        : key === "compositionEntries" ? `${item.owner}:${item.name}:${item.location?.file}:${item.location?.line}`
          : `${item.owner}:${item.nodeId}:${item.path}`,
    item,
  ])).values()];
  return { apiVersion: "monoatlas.ports-and-adapters/v1", status,
    boundaries: unique("boundaries"), symbols: unique("symbols"), relations: unique("relations"),
    bindings: unique("bindings"), compositionEntries: unique("compositionEntries"),
    adapterPoints: unique("adapterPoints"), unknown };
}
