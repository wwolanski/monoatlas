import { getAgentContext } from "@repoatlas/analyzer";

import { portBindingText } from "#cli/presentation/ports-and-adapters.js";
import { writeJson } from "#cli/presentation/write-json.js";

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

function contextText(report, full) {
  const lines = [];
  const limit = full ? Infinity : 8;
  function section(title, pointer, entries) {
    if (!entries.length) return;
    lines.push("", title, ...entries.slice(0, limit).map((entry) => `  ${entry}`));
    if (entries.length > limit) lines.push(`  … ${entries.length - limit} more. Use --select ${pointer} to inspect the list.`);
  }
  const selected = report.declaration;
  const location = (item) => [item.path ?? item.file, item.line].filter(Boolean).join(":");
  if (report.status === "ambiguous" || report.status === "not-found") {
    if (report.reason === "missing-path") return `Path not found: ${report.query.target}`;
    lines.push(`Symbol ${report.query.symbol}: ${report.status}`);
    section("Candidate declarations", "/candidates", report.candidates.map((item) => `${location(item)}  ${item.qualifiedName}`));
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
  if (!selected) section("Declarations", "/declarations", report.declarations.map((item) => `${item.qualifiedName}  ${location(item)}`));
  section("Public entries", "/publicEntries", report.publicEntries.map((entry) => `${entry.key ?? entry.path}  ${entry.source ?? entry.path ?? ""}`.trim()));
  section("Architecture choices", "/boundary/context/decisions", (report.boundary?.context?.decisions ?? []).map((decision) =>
    `${decision.id} = ${decision.value}`));
  const policy = report.verification.applicableRules.map((rule) => {
    const control = rule.excepted ? "exception for this path" : rule.enabled === false ? "disabled" :
      rule.severity ? `violation severity: ${rule.severity}` : "";
    const summary = rule.importSource?.policies.map(({ description }) => description).join(" ") || rule.summary;
    return `${rule.ruleId}${control ? ` (${control})` : ""}  ${summary ?? ""}`.trim();
  });
  section("Policy for this path", "/verification/applicableRules", [...new Set(policy)]);
  const unresolved = report.verification.unresolvedRules;
  if (unresolved.length) {
    lines.push("", "Rules with unconfirmed scope");
    const reasons = Map.groupBy(unresolved, (rule) => rule.reason);
    for (const [reason, rules] of reasons) {
      const ids = [...new Set(rules.map((rule) => rule.ruleId))];
      const shown = full ? ids : ids.slice(0, 5);
      const more = ids.length > shown.length ? ` (+${ids.length - shown.length} more; --select /verification/unresolvedRules)` : "";
      lines.push(`  ${shown.join(", ")}${more} — ${reason}`);
    }
  }
  const graph = report.portsAndAdapters;
  const symbols = new Map(graph.symbols.map((item) => [item.id, item]));
  section("Observed outbound port bindings", "/portsAndAdapters/bindings",
    (graph.bindings ?? []).map((binding) => portBindingText(binding, symbols).join("\n  ")));
  section("Observed architectural relations", "/portsAndAdapters/relations", graph.relations.map((edge) => {
    const source = symbols.get(edge.source);
    const target = symbols.get(edge.target);
    return `${source?.name ?? edge.source} → ${target?.name ?? edge.target}  [${edge.kind}]  ${location(edge.location ?? {})}`;
  }));
  section("Observed consumer files", "/consumers", report.consumers);
  if (report.impact) {
    const countFiles = (entries) => new Set(entries.map(({ path }) => path)).size;
    const external = countFiles(report.impact.observedExternalConsumers);
    const unassigned = countFiles(report.impact.unassignedConsumers);
    lines.push(`Observed consumer files outside this owner: ${external}. Files with undetermined ownership: ${unassigned}.`);
  }
  section("Related test files", "/verification/relatedTests", report.verification.relatedTests);
  const testing = report.verification.testing;
  section("Verification declared for the owner (not run)", "/verification/testing", [
    ...(testing?.suites ?? []).map((suite) => `repoatlas tests run --suite ${suite.id}  (${suite.provenance === "linked-test" ? "linked test" : "owner candidate"})`),
    ...(testing?.gates ?? []).map((gate) => `repoatlas tests run --gate ${gate.id}`),
  ]);
  section("Evidence limits", "/limitations", report.limitations.map((item) => typeof item === "string" ? item : [location(item), item.reason ?? item.message].filter(Boolean).join("  ")));
  const anchors = [selected?.qualifiedName ?? report.query.target, ...graph.symbols.map((item) => item.name)];
  lines.push("", `CodeGraph query for tracing calls: ${[...new Set(anchors.filter(Boolean))].slice(0, 6).join(" ")}`);
  return lines.join("\n");
}

export async function runContextCommand({ root, forwarded, format = "text", full = false, write }) {
  const query = queryArguments(forwarded);
  try {
    const report = await getAgentContext({ root, ...query });
    if (format === "json") writeJson(write, report);
    else write(contextText(report, full));
    return { ok: report.status === "resolved", command: "context", diagnostics: [], errors: [], context: report };
  } catch (error) {
    const errors = [{ stage: "context", code: error.code ?? "CONTEXT_ERROR", message: error.message }];
    if (format === "json") writeJson(write, { apiVersion: "repoatlas.agent-context/v1", status: "error", errors });
    else write(`ERROR ${errors[0].code}\n${error.message}`);
    return { ok: false, command: "context", errors, diagnostics: [] };
  }
}
