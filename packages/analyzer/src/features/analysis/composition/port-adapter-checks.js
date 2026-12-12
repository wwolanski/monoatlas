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
