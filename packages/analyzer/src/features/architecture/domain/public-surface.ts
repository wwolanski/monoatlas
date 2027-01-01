import { forwardedBindings } from "#src/features/architecture/domain/export-origin.js";
import type { exportOrigins } from "#src/features/architecture/domain/export-origin.js";
import type { Binding, ExportEdge, SurfaceBinding } from "#src/features/architecture/domain/export-origin.types.js";

interface Link { edge: ExportEdge; fact: SurfaceBinding }
interface Site { path: string; line?: number; column?: number; host?: string }
interface Finding extends Site { ruleId: string; details: string }
interface Scope {
  entry: (path: string) => boolean;
  infrastructure: (path: string) => boolean;
  composition: (edge: ExportEdge) => boolean;
  unknown: (site: Site, rule: string, reason: string) => void;
}

/** Additional public surface evidence never becomes an identity edge. In particular,
 * arguments passed to a use-case factory are private unless the factory projects them. */
export function publicSurface(edges: readonly ExportEdge[], origins: ReturnType<typeof exportOrigins>, scope: Scope): Finding[] {
  const links = new Map<string, Link[]>();
  const declarations = new Map<string, NonNullable<ExportEdge["targetDeclarations"]>[number]>();
  const key = (host: string | undefined, path: string, symbol: string) => JSON.stringify([host, path, symbol]);
  const roots = new Map<string, { edge: ExportEdge; binding: Binding; direct: boolean }>();
  for (const edge of edges) {
    const target = edge.sourceTarget ?? edge.target;
    if (!target || edge.status && edge.status !== "resolved") continue;
    for (const declaration of edge.targetDeclarations ?? []) declarations.set(key(edge.host, target, declaration.exported), declaration);
    const entry = scope.entry(edge.path);
    if (entry) for (const binding of forwardedBindings(edge)) {
      roots.set(key(edge.host, edge.path, binding.exported) + target, { edge, binding, direct: false });
    }
    for (const fact of edge.surface ?? []) {
      const id = key(edge.host, edge.path, fact.exported);
      const group = links.get(id) ?? [];
      group.push({ edge, fact });
      links.set(id, group);
      if (entry) roots.set(id, { edge, binding: fact, direct: true });
    }
  }
  const findings = new Map<string, Finding>();
  for (const { edge, binding, direct } of roots.values()) {
    const { path, host } = edge;
    const site = { path, host, line: binding.line ?? edge.line, column: binding.column ?? edge.column };
    const seen = new Set<string>();
    const completed = new Set<string>();
    const uncertain = (reason: string) => scope.unknown(site, "API-001", reason);
    const report = (ruleId: string, reason: string) => {
      const id = key(ruleId, path, binding.exported);
      if (!findings.has(id)) findings.set(id, { path, line: site.line, column: site.column, ruleId,
        details: `Public entry "${path}:${site.line ?? 1}" exports "${binding.exported}". ${reason}` });
    };
    const trace = (file: string, symbol: string, chain: string[], typesOnly = false) => {
      const id = key(host, file, symbol);
      const group = links.get(id);
      const state = id + String(typesOnly);
      if (!group || completed.has(state)) return;
      // A recursive signature references a declaration whose remaining members
      // are already being visited. Value cycles still have no proven origin.
      if (typesOnly && seen.has(id)) return;
      if (seen.has(id) || seen.size >= 48) {
        uncertain("Cyclic or excessively deep public surface dependency.");
        return;
      }
      seen.add(id);
      const operations = new Map<number, string>();
      for (const { edge: link, fact } of group) {
        const { relation, member } = fact;
        if (relation === "argument" || typesOnly && relation !== "signature") continue;
        const via = [...chain, `${file}:${fact.line} (${symbol})`];
        for (const origin of origins(link, fact.imported, uncertain)) {
          const declaration = declarations.get(key(host, origin.path, origin.symbol));
          const source = `${origin.path}${declaration ? ":" + declaration.line : ""} (${origin.symbol}${member ? "." + member : ""})`;
          if (relation === "dynamic") {
            if (scope.infrastructure(origin.path)) uncertain("Computed property cannot establish a unique public implementation.");
            continue;
          }
          if (relation === "operation") {
            if (scope.composition(link) && scope.infrastructure(origin.path) && fact.call !== undefined) operations.set(fact.call, source);
            continue;
          }
          if (relation === "factory") {
            if (!member && declaration?.parameter !== undefined) {
              traceFactoryArguments(group, fact, declaration.parameter, via, source, origins, scope, uncertain, report, trace);
            }
            if (member || scope.infrastructure(origin.path) && !declaration?.creates) continue;
          }
          if (scope.infrastructure(origin.path)) {
            report("API-001", `Private infrastructure exposure (${relation}) through ${[...via, source].join(" -> ")}.`);
          } else if (relation !== "instance") {
            trace(origin.path, origin.symbol, via, relation === "signature");
          }
        }
      }
      if (operations.size >= 2) report("API-025",
        `Composition operation ${file} (${symbol}) runs request-driven infrastructure calls: ${[...operations.values()].join(", ")}. Move the sequence to Application and inject the implementations in Composition.`);
      seen.delete(id);
      completed.add(state);
    };
    if (direct) trace(path, binding.exported, []);
    else for (const origin of origins(edge, binding.imported)) {
      if (!scope.infrastructure(origin.path)) trace(origin.path, origin.symbol, []);
    }
  }
  return [...findings.values()];
}

function traceFactoryArguments(
  group: readonly Link[], fact: SurfaceBinding, parameter: number, via: readonly string[], source: string,
  origins: ReturnType<typeof exportOrigins>, scope: Scope, uncertain: (reason: string) => void,
  report: (ruleId: string, reason: string) => void,
  trace: (file: string, symbol: string, chain: string[], typesOnly?: boolean) => void,
) {
  for (const argument of group) {
    if (argument.fact.relation !== "argument" || argument.fact.call !== fact.call || argument.fact.parameter !== parameter) continue;
    for (const ref of origins(argument.edge, argument.fact.imported, uncertain)) {
      if (scope.infrastructure(ref.path)) report("API-001",
        `Factory exposes a private argument through ${[...via, source, ref.path + " (" + ref.symbol + ")"].join(" -> ")}.`);
      else trace(ref.path, ref.symbol, [...via, source]);
    }
  }
}
