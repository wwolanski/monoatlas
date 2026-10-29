/** Render the shared serializable graph without inferring additional relationships. */
export function portsAndAdaptersText(label, graph) {
  if (!graph) return [];
  const lines = [`${label}: ${graph.status ?? "unknown"}`];
  for (const boundary of graph.boundaries ?? []) lines.push(`  Boundary: ${boundary.path} (${boundary.owner}; ${boundary.responsibility}; ${boundary.provenance?.map((origin) => origin.id).join(", ") || "declared"})`);
  const symbols = new Map((graph.symbols ?? []).map((symbol) => [symbol.id, symbol]));
  for (const symbol of graph.symbols ?? []) lines.push(`  Symbol: ${symbol.owner}:${symbol.file}#${symbol.name} [${symbol.responsibilities.join(", ")}]`);
  for (const relation of graph.relations ?? []) {
    const source = symbols.get(relation.source);
    const target = symbols.get(relation.target);
    const sourceLabel = source ? `${source.file}#${source.name}` : relation.source;
    const targetLabel = target ? `${target.file}#${target.name}` : relation.target;
    lines.push(`  Relation: ${relation.kind} ${sourceLabel} -> ${targetLabel} (${relation.recognition}; ${relation.provenance}; ${relation.location.file})`);
  }
  for (const point of graph.adapterPoints ?? []) lines.push(`  Adapter point: ${point.file}#${point.name} (${point.status}; ports: ${point.ports.join(", ") || "none"}; ${point.reason})`);
  for (const item of graph.unknown ?? []) lines.push(`  Unknown: ${JSON.stringify(item)}`);
  return lines;
}
