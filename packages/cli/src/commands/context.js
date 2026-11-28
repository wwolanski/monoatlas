import { getAgentContext } from "@repoatlas/analyzer";

function queryArguments(forwarded) {
  let target;
  let symbol;
  for (let index = 0; index < forwarded.length; index += 1) {
    const arg = forwarded[index];
    if (arg === "--symbol" || arg.startsWith("--symbol=")) {
      if (symbol !== undefined) throw new Error("--symbol may only be supplied once.");
      symbol = arg === "--symbol" ? forwarded[++index] : arg.slice("--symbol=".length);
      if (!symbol?.trim() || symbol.startsWith("-")) throw new Error("--symbol requires a declaration name.");
    } else if (target === undefined && !arg.startsWith("-")) target = arg;
    else throw new Error("Usage: repoatlas context [path] [--symbol NAME] [--format text|json]");
  }
  if (!target && !symbol) throw new Error("repoatlas context requires a path or --symbol NAME.");
  return { target, symbol };
}

function section(lines, title, entries, limit = 8) {
  if (!entries.length) return;
  lines.push("", title, ...entries.slice(0, limit).map((entry) => `  ${entry}`));
  if (entries.length > limit) lines.push(`  … ${entries.length - limit} more in --format json`);
}

function contextText(report) {
  const lines = [];
  const selected = report.declaration;
  const location = (item) => [item.path ?? item.file, item.line].filter(Boolean).join(":");
  if (report.status === "ambiguous" || report.status === "not-found") {
    if (report.reason === "missing-path") return `Path not found: ${report.query.target}`;
    lines.push(`Symbol ${report.query.symbol}: ${report.status}`);
    section(lines, "Candidate declarations", report.candidates.map((item) => `${location(item)}  ${item.qualifiedName}`));
    if (report.candidates.length) lines.push("Supply the declaration path with --symbol to narrow the query.");
    return lines.join("\n");
  }
  lines.push(selected ? `${selected.kind} ${selected.name}  ${location(selected)}` : report.query.target);
  const owner = report.owner;
  lines.push(`Owner: ${[owner?.applicationId ?? owner?.packageId ?? owner?.owner?.kind, owner?.unitId].filter(Boolean).join(" / ") || "unknown"}`);
  if (report.boundary?.module || report.boundary?.role) {
    const roles = new Set([report.boundary.module, report.boundary.role].filter(Boolean));
    lines.push(`Boundary: ${[...roles].join(" / ")}  ${report.boundary.path}`);
  }
  if (!selected) section(lines, "Declarations", report.declarations.map((item) => `${item.qualifiedName}  ${location(item)}`));
  section(lines, "Public entries", report.publicEntries.map((entry) => `${entry.key ?? entry.path}  ${entry.source ?? entry.path ?? ""}`.trim()));
  section(lines, "Architecture choices", (report.boundary?.context?.decisions ?? []).map((decision) =>
    `${decision.id} = ${decision.value}`));
  const policy = report.verification.applicableRules.map((rule) => {
    const control = rule.excepted ? "exception for this path" : rule.enabled === false ? "disabled" :
      rule.severity ? `violation severity: ${rule.severity}` : "";
    const summary = rule.importSource?.policies.map(({ description }) => description).join(" ") || rule.summary;
    return `${rule.ruleId}${control ? ` (${control})` : ""}  ${summary ?? ""}`.trim();
  });
  section(lines, "Policy for this path", [...new Set(policy)]);
  const unresolved = report.verification.unresolvedRules;
  if (unresolved.length) {
    lines.push("", "Rules with unconfirmed scope");
    const reasons = Map.groupBy(unresolved, (rule) => rule.reason);
    for (const [reason, rules] of reasons) {
      const ids = [...new Set(rules.map((rule) => rule.ruleId))];
      const more = ids.length > 5 ? ` (+${ids.length - 5} more in --format json)` : "";
      lines.push(`  ${ids.slice(0, 5).join(", ")}${more} — ${reason}`);
    }
  }
  const graph = report.portsAndAdapters;
  const symbols = new Map(graph.symbols.map((item) => [item.id, item]));
  section(lines, "Observed architectural relations", graph.relations.map((edge) => {
    const source = symbols.get(edge.source);
    const target = symbols.get(edge.target);
    return `${source?.name ?? edge.source} → ${target?.name ?? edge.target}  [${edge.kind}]  ${location(edge.location ?? {})}`;
  }));
  section(lines, "Observed consumer files", report.consumers);
  if (report.impact) {
    const countFiles = (entries) => new Set(entries.map(({ path }) => path)).size;
    const external = countFiles(report.impact.observedExternalConsumers);
    const unassigned = countFiles(report.impact.unassignedConsumers);
    lines.push(`Observed consumer files outside this owner: ${external}. Files with undetermined ownership: ${unassigned}.`);
  }
  section(lines, "Related test files", report.verification.relatedTests);
  const testing = report.verification.testing;
  section(lines, "Verification declared for the owner (not run)", [
    ...(testing?.suites ?? []).map((suite) => `repoatlas tests run --suite ${suite.id}  (${suite.provenance === "linked-test" ? "linked test" : "owner candidate"})`),
    ...(testing?.gates ?? []).map((gate) => `repoatlas tests run --gate ${gate.id}`),
  ]);
  section(lines, "Evidence limits", report.limitations.map((item) => typeof item === "string" ? item : [location(item), item.reason ?? item.message].filter(Boolean).join("  ")));
  const anchors = [selected?.qualifiedName ?? report.query.target, ...graph.symbols.map((item) => item.name)];
  lines.push("", `CodeGraph query for tracing calls: ${[...new Set(anchors.filter(Boolean))].slice(0, 6).join(" ")}`);
  return lines.join("\n");
}

export async function runContextCommand({ root, forwarded, format = "text", write }) {
  const query = queryArguments(forwarded);
  try {
    const report = await getAgentContext({ root, ...query });
    write(format === "json" ? JSON.stringify(report) : contextText(report));
    return { ok: report.status === "resolved", command: "context", diagnostics: [], errors: [], context: report };
  } catch (error) {
    const errors = [{ stage: "context", code: error.code ?? "CONTEXT_ERROR", message: error.message }];
    write(format === "json" ? JSON.stringify({ apiVersion: "repoatlas.agent-context/v1", status: "error", errors }) : `ERROR ${errors[0].code}\n${error.message}`);
    return { ok: false, command: "context", errors, diagnostics: [] };
  }
}
