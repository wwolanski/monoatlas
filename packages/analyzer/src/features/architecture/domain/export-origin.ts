import type { Binding, ExportEdge } from "#src/features/architecture/domain/export-origin.types.js";
interface Origin { path: string; symbol: string }

export function forwardedBindings(edge: ExportEdge): readonly Binding[] {
  return edge.forwarded ?? (edge.form === "re-export"
    ? (edge.importedNames ?? ["*"]).map(name => ({ imported: name, exported: name })) : []);
}

/** Follow only static symbol forwarding within one resolver host. Explicit names
 * shadow wildcard routes. Competing stars and cycles cannot prove an origin. */
export function exportOrigins(edges: readonly ExportEdge[]) {
  const links = new Map<string, { target: string; binding: Binding }[]>();
  const key = (host: string | undefined, path: string) => JSON.stringify([host, path]);
  for (const edge of edges) {
    const target = edge.sourceTarget ?? edge.target;
    if (!target || edge.status && edge.status !== "resolved") continue;
    const bindings = forwardedBindings(edge);
    if (!bindings.length) continue;
    const id = key(edge.host, edge.path);
    const rows = links.get(id) ?? [];
    for (const binding of bindings) rows.push({ target, binding });
    links.set(id, rows);
  }
  return (edge: ExportEdge, symbol: string, unknown?: (reason: string) => void): Origin[] => {
    const seen = new Set<string>();
    const trace = (path: string, name: string): Origin[] => {
      const id = key(edge.host, path);
      const identity = JSON.stringify([id, name]);
      if (seen.has(identity)) {
        unknown?.("Cyclic re-export chain.");
        return [];
      }
      const routes = (links.get(id) ?? []).filter(({ binding }) => name === "*" ||
        binding.exported === name || binding.exported === "*" && !binding.except?.includes(name));
      if (!routes.length) return [{ path, symbol: name }];
      if (name !== "*" && new Set(routes.filter(({ binding }) => binding.exported === "*").map(({ target }) => target)).size > 1) {
        unknown?.("Competing wildcard routes cannot establish a unique symbol origin.");
        return [];
      }
      if (name !== "*" && routes.filter(({ binding }) => binding.exported === name).length > 1) {
        unknown?.("Competing explicit exports cannot establish a unique symbol origin.");
        return [];
      }
      seen.add(identity);
      const result = routes.flatMap(({ target, binding }) =>
        trace(target, binding.exported === "*" ? name : binding.imported));
      seen.delete(identity);
      return result;
    };
    const target = edge.sourceTarget ?? edge.target;
    return target ? trace(target, symbol) : [];
  };
}

export function infrastructureExposure(path: string, symbol: string, target: string, firstTarget = target): string {
  const via = firstTarget === target ? "" : ` through "${firstTarget}"`;
  return `Public entry "${path}" exposes "${symbol}"${via} from private infrastructure "${target}".`;
}
