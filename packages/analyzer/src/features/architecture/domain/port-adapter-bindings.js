const inside = (parent, candidate) => typeof parent === "string" && typeof candidate === "string" &&
  (candidate === parent || candidate.startsWith(`${parent}/`));

export function compositionEntriesAt(entries, paths) {
  return entries.filter((entry) => typeof entry?.file === "string" && typeof entry?.export === "string" &&
    paths.some((path) => inside(path, entry.file)));
}

export function describePortAdapterBindingFinding(finding) {
  const requirement = finding.dependency ? `dependency '${finding.dependency}'` : "port parameter";
  const operation = finding.operation.slice(finding.operation.lastIndexOf("#") + 1);
  const ports = finding.ports.map((port) => port.slice(port.lastIndexOf("#") + 1)).join(", ");
  const issue = finding.status === "mismatched" ? "supplies an adapter for a different port to" : "omits";
  return `Composition entry '${finding.entry}' ${issue} the required ${requirement} for '${ports}' in its call to '${operation}'.`;
}

/** Evaluate only configured composition exports against statically collected port bindings.
 * @param {{ graph?: object, entries?: readonly object[], owner?: object|string }} [options]
 */
export function evaluatePortAdapterBindings({ graph, entries = [], owner } = {}) {
  const findings = [];
  const reported = new Set();
  const unknown = [];
  const paths = new Set();
  const compositionPaths = (graph?.boundaries ?? []).filter((boundary) =>
    boundary.nodeId === "feature.composition" && boundary.owner === owner).map(({ path }) => path);
  const configured = compositionEntriesAt(entries, compositionPaths);

  for (const entry of configured) {
    paths.add(entry.file);
    const declaration = (graph?.compositionEntries ?? []).find((candidate) =>
      candidate.owner === owner && candidate.name === entry.export && candidate.location?.file === entry.file);
    if (!declaration) {
      unknown.push({ owner, file: entry.file, entry: entry.export, reason: "configured-composition-export-not-found" });
      continue;
    }

    const bindings = (graph?.bindings ?? []).filter((binding) => binding.owner === owner &&
      binding.entries?.includes(entry.export) && binding.location?.file === entry.file);
    const unresolvedEntryFacts = (graph?.unknown ?? []).some((item) =>
      (item.file ?? item.path) === entry.file && (item.entries ?? []).includes(entry.export));
    if (!declaration.hasApplicationCall && !bindings.length && !unresolvedEntryFacts) {
      unknown.push({ owner, file: entry.file, line: declaration.location?.line, column: declaration.location?.column, entry: entry.export,
        reason: "configured-composition-entry-has-no-recognized-application-call" });
    }
    for (const binding of bindings) {
      paths.add(binding.location.file);
      if (binding.status === "missing" || binding.status === "mismatched") {
        const key = JSON.stringify([entry.file, entry.export, binding.location.line, binding.location.column,
          binding.operation, binding.parameter, binding.dependency, binding.ports, binding.status]);
        if (reported.has(key)) continue;
        reported.add(key);
        findings.push({ ruleId: "BOUNDARY-063", path: binding.location.file,
          line: binding.location.line, column: binding.location.column,
          owner, entry: entry.export, operation: binding.operation,
          dependency: binding.dependency, ports: binding.ports, candidates: binding.candidates,
          status: binding.status });
      } else if (binding.status === "unknown") {
        unknown.push({ owner, file: binding.location.file, line: binding.location.line,
          column: binding.location.column, entry: entry.export, operation: binding.operation, parameter: binding.parameter,
          dependency: binding.dependency, ports: binding.ports, reason: binding.reason ?? "composition-binding-unresolved" });
      }
    }

    for (const item of graph?.unknown ?? []) {
      if ((item.file ?? item.path) !== entry.file || !(item.entries ?? []).includes(entry.export)) continue;
      unknown.push({ owner, file: item.file ?? item.path, line: item.line, column: item.column,
        entry: entry.export, ...(item.targetId ? { operation: item.targetId } : {}),
        ...(item.parameter !== undefined ? { parameter: item.parameter } : {}),
        ...(item.dependency ? { dependency: item.dependency } : {}),
        ...(item.reasonDetail ? { reasonDetail: item.reasonDetail } : {}),
        reason: item.reason ?? item.code ?? "composition-entry-unresolved" });
    }
  }

  return { findings, unknown, paths: [...paths].sort() };
}
