interface Location { file: string; line?: number; column?: number }
interface PortSymbol {
  id: string;
  owner: string;
  file: string;
  name: string;
  responsibilities: readonly string[];
}

interface Binding {
  owner: string;
  composition: string;
  operation: string;
  parameter: number;
  dependency?: string;
  ports?: readonly string[];
  status: string;
  location?: Location;
  reason?: string;
  candidates?: readonly { kind: string; symbolId: string; location?: Location }[];
}

interface PortsGraph {
  apiVersion: string;
  status: string;
  boundaries?: readonly { owner: string; path: string; responsibility: string; provenance?: readonly { id: string }[] }[];
  symbols?: readonly PortSymbol[];
  relations?: readonly { source: string; target: string; kind: string; recognition: string; provenance: string; location: Location }[];
  bindings?: readonly Binding[];
  adapterPoints?: readonly { file: string; name: string; status: string; ports: readonly string[]; reason?: string }[];
  unknown?: readonly unknown[];
}

/** Render a single consumer slot with its provider candidates and their locations. */
export function portBindingText(binding: Binding, symbols: ReadonlyMap<string, PortSymbol>): string[] {
  const symbolLabel = (id: string) => {
    const symbol = symbols.get(id);
    return symbol ? `${symbol.file}#${symbol.name}` : id;
  };
  const locationLabel = (location?: Location) => [location?.file, location?.line, location?.column]
    .filter((value) => value !== undefined).join(":");
  const operation = symbolLabel(binding.operation);
  const composition = symbolLabel(binding.composition);
  const dependency = binding.dependency ? ` ${binding.dependency}` : ` parameter ${binding.parameter}`;
  const ports = (binding.ports ?? []).map(symbolLabel);
  const lines = [`Port binding: ${binding.status} ${composition} -> ${operation}${dependency} [ports: ${ports.join(", ") || "unknown"}; ${locationLabel(binding.location)}]`];
  for (const candidate of binding.candidates ?? []) {
    lines.push(`  Candidate: ${candidate.kind} ${symbolLabel(candidate.symbolId)} [${locationLabel(candidate.location)}]`);
  }
  if (binding.reason) lines.push(`  Reason: ${binding.reason}`);
  return lines;
}

/** Render the shared serializable graph without inferring additional relationships. */
export function portsAndAdaptersText(label: string, graph?: PortsGraph | null): string[] {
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
  for (const binding of graph.bindings ?? []) {
    lines.push(...portBindingText(binding, symbols).map((line) => `  ${line}`));
  }
  for (const point of graph.adapterPoints ?? []) lines.push(`  Adapter point: ${point.file}#${point.name} (${point.status}; ports: ${point.ports.join(", ") || "none"}; ${point.reason})`);
  for (const item of graph.unknown ?? []) lines.push(`  Unknown: ${JSON.stringify(item)}`);
  return lines;
}
