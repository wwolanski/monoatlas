import { getAgentContext } from "@monoatlas/analyzer";


import type { CommandOptions } from "#cli/cli-contract.types.js";
import { commandError } from "#cli/command-error.js";
import { isRecord } from "#cli/presentation/json-view.js";
import type { portsAndAdaptersText } from "#cli/presentation/ports-and-adapters.js";
import { portBindingText } from "#cli/presentation/ports-and-adapters.js";
import { writeJson } from "#cli/presentation/write-json.js";

interface CommandResult { ok: boolean; command: string; diagnostics: unknown[]; errors: unknown[]; [key: string]: unknown }

function queryArguments(forwarded: string[]) {
  let target;
  let symbol;
  for (let index = 0; index < forwarded.length; index += 1) {
    const arg = forwarded[index];
    if (arg === "--symbol" || arg.startsWith("--symbol=")) {
      if (symbol !== undefined) throw new Error("--symbol may only be supplied once.");
      symbol = arg === "--symbol" ? forwarded[++index] : arg.slice("--symbol=".length);
      if (!symbol?.trim() || symbol.startsWith("-")) throw new Error("--symbol requires a declaration name.");
    } else if (target === undefined && !arg.startsWith("-")) target = arg;
    else throw new Error("Usage: matlas context [path] [--symbol NAME] [--format text|json]");
  }
  if (!target && !symbol) throw new Error("matlas context requires a path or --symbol NAME.");
  return { target, symbol };
}

type Graph = NonNullable<Parameters<typeof portsAndAdaptersText>[1]>;
interface ContextLocation { path?: string; file?: string; line?: number }
interface ContextFileSelection {
  visible: boolean;
  tracked: boolean | null;
  reason: string;
  rule?: { path: string; line: number; pattern: string };
}
interface ContextDeclaration extends ContextLocation {
  kind: string;
  name: string;
  qualifiedName: string;
  overloads?: { line: number; column: number; signature: string }[];
}
interface ContextCandidateResult {
  status: string;
  query: { target: string | null; symbol: string | null };
  reason?: string;
  fileSelection?: ContextFileSelection;
  limitations?: string[];
  candidates: (ContextLocation & { qualifiedName: string })[];
}
interface ContextResolvedResult {
  status: string;
  query: { target: string | null; symbol: string | null };
  reason?: string;
  fileSelection?: ContextFileSelection;
  candidates?: undefined;
  declaration?: ContextDeclaration | null;
  declarations: (ContextLocation & { qualifiedName: string })[];
  owner?: { applicationId?: string; packageId?: string; owner?: { kind?: string }; unitId?: string } | null;
  boundary?: { module?: string; role?: string; path?: string; context?: { decisions?: { id: string; value: unknown }[] } } | null;
  publicEntries: { key?: string; path?: string; source?: string }[];
  verification: {
    applicableRules: { ruleId: string; excepted?: boolean; enabled?: boolean; severity?: string; summary?: string; importSource?: { policies: { description: string }[] } }[];
    unresolvedRules: { reason: string; ruleId: string }[];
    relatedTests: string[];
    testing?: OptionalEvidence["testing"];
  };
  portsAndAdapters: Required<Pick<Graph, "symbols" | "relations">> & Pick<Graph, "bindings">;
  consumers: string[];
  impact?: OptionalEvidence["impact"];
  limitations: (string | (ContextLocation & { reason?: string; message?: string }))[];
}
type ContextResult = ContextCandidateResult | ContextResolvedResult;
type GetAgentContext = (options: { root: string; target?: string; symbol?: string }) => Promise<unknown>;
const getAgentContextTyped = getAgentContext as GetAgentContext;

function isContextResult(value: unknown): value is ContextResult {
  if (!isRecord(value) || typeof value.status !== "string" || !isRecord(value.query)) return false;
  const query = value.query;
  if (!["target", "symbol"].every((key) => typeof query[key] === "string" || query[key] === null)) return false;
  if (Array.isArray(value.candidates)) {
    return value.candidates.every((item: unknown) => isRecord(item) && typeof item.qualifiedName === "string" &&
      (item.path === undefined || typeof item.path === "string") && (item.file === undefined || typeof item.file === "string") &&
      (item.line === undefined || typeof item.line === "number"));
  }
  if (isRecord(value.declaration) && value.declaration.overloads !== undefined) {
    const overloads = value.declaration.overloads;
    if (!Array.isArray(overloads) || !overloads.every((entry: unknown) => isRecord(entry) &&
      typeof entry.signature === "string" && typeof entry.line === "number" && typeof entry.column === "number")) return false;
  }
  if (!Array.isArray(value.declarations) ||
      !Array.isArray(value.publicEntries) || !Array.isArray(value.consumers) ||
      !Array.isArray(value.limitations) || !isRecord(value.verification) ||
      !Array.isArray(value.verification.applicableRules) || !Array.isArray(value.verification.unresolvedRules) ||
      !Array.isArray(value.verification.relatedTests) || !isRecord(value.portsAndAdapters) ||
      !Array.isArray(value.portsAndAdapters.symbols) || !Array.isArray(value.portsAndAdapters.relations)) return false;
  return value.declarations.every((item: unknown) => isRecord(item) && typeof item.qualifiedName === "string" &&
    (item.path === undefined || typeof item.path === "string") && (item.file === undefined || typeof item.file === "string") &&
    (item.line === undefined || typeof item.line === "number")) &&
    value.consumers.every((item: unknown) => typeof item === "string") &&
    value.verification.applicableRules.every((item: unknown) => isRecord(item) && typeof item.ruleId === "string") &&
    value.verification.unresolvedRules.every((item: unknown) => isRecord(item) && typeof item.reason === "string" && typeof item.ruleId === "string");
}
interface OptionalEvidence {
  impact?: { observedExternalConsumers: { path: string }[]; unassignedConsumers: { path: string }[] } | null;
  testing?: { status?: string; owner?: { owner: string } | null; suites?: { id: string; provenance: string }[]; gates?: { id: string }[] } | null;
}

function appendFileSelection(lines: string[], selection: ContextResult["fileSelection"]) {
  if (!selection) return;
  lines.push(`File selection: ${selection.visible ? "included" : "excluded"}; reason: ${selection.reason}; tracked: ${selection.tracked === null ? "unknown" : selection.tracked ? "yes" : "no"}`);
  if (selection.rule) lines.push(`Selection rule: ${selection.rule.path}:${selection.rule.line} ${JSON.stringify(selection.rule.pattern)}`);
}

function contextText(report: ContextResult, full: boolean) {
  const lines: string[] = [];
  const limit = full ? Infinity : 8;
  function section(title: string, pointer: string, entries: string[]) {
    if (!entries.length) return;
    lines.push("", title, ...entries.slice(0, limit).map((entry) => `  ${entry}`));
    if (entries.length > limit) lines.push(`  … ${entries.length - limit} more. Use --select ${pointer} to inspect the list.`);
  }

  const location = (item: { path?: string; file?: string; line?: number }) => [item.path ?? item.file, item.line].filter(Boolean).join(":");
  if ("candidates" in report && report.candidates) {
    lines.push(report.query.symbol ? `Symbol ${report.query.symbol}: ${report.status}` : `${report.query.target ?? "Path"}: ${report.status}`);
    appendFileSelection(lines, report.fileSelection);
    if ("reason" in report && report.reason === "missing-path") lines.push(`Path not found: ${report.query.target}`);
    section("Candidate declarations", "/candidates", report.candidates.map((item) => `${location(item)}  ${item.qualifiedName}`));
    if (report.candidates.length) lines.push("Supply the declaration path with --symbol to narrow the query.");
    section("Evidence limits", "/limitations", (report.limitations ?? []));
    return lines.join("\n");
  }
  const selected = report.declaration;
  lines.push(selected ? `${selected.kind} ${selected.name}  ${location(selected)}${selected.overloads ? " (implementation)" : ""}` : report.query.target ?? "");
  if (selected?.overloads) {
    section("Overload signatures", "/declaration/overloads", selected.overloads.map(({ line, column, signature }) =>
      `${selected.path}:${line}:${column}  ${signature}`));
  }
  appendFileSelection(lines, report.fileSelection);
  const owner = report.owner;
  lines.push(`Architecture owner (/owner): ${[owner?.applicationId ?? owner?.packageId ?? owner?.owner?.kind, owner?.unitId].filter(Boolean).join(" / ") || "unknown"}`);
  if (report.boundary?.module || report.boundary?.role) {
    const roles = new Set([report.boundary.module, report.boundary.role].filter(Boolean));
    lines.push(`Boundary: ${[...roles].join(" / ")}  ${report.boundary.path}`);
  }
  if (!selected) section("Declarations", "/declarations", report.declarations.map((item) => `${item.qualifiedName}  ${location(item)}`));
  section("Public entries", "/publicEntries", report.publicEntries.map((entry) => `${entry.key ?? ("path" in entry ? entry.path : undefined)}  ${entry.source ?? ("path" in entry ? entry.path : undefined) ?? ""}`.trim()));
  section("Architecture choices", "/boundary/context/decisions", (report.boundary?.context?.decisions ?? []).map((decision: { id: string; value: unknown }) =>
    `${decision.id} = ${String(decision.value)}`));
  const policy = report.verification.applicableRules.map((rule) => {
    const control = rule.excepted ? "exception for this path" : rule.enabled === false ? "disabled" :
      rule.severity ? `violation severity: ${rule.severity}` : "";
    const summary = rule.importSource?.policies.map(({ description }: { description: string }) => description).join(" ") || rule.summary;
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
  const evidence: OptionalEvidence = { impact: report.impact, testing: report.verification.testing };
  if (evidence.impact) {
    const countFiles = (entries: { path: string }[]) => new Set(entries.map(({ path }) => path)).size;
    const external = countFiles(evidence.impact.observedExternalConsumers);
    const unassigned = countFiles(evidence.impact.unassignedConsumers);
    lines.push(`Observed consumer files outside this owner: ${external}. Files with undetermined ownership: ${unassigned}.`);
  }
  section("Related test files", "/verification/relatedTests", report.verification.relatedTests);
  const testing = evidence.testing;
  if (testing) lines.push(`Testing owner (/verification/testing/owner): ${testing.owner?.owner ?? "unknown"}; status: ${testing.status ?? "unknown"}`);
  section("Verification declared for the owner (not run)", "/verification/testing", [
    ...(testing?.suites ?? []).map((suite) => `matlas tests run --suite ${suite.id}  (${suite.provenance === "linked-test" ? "linked test" : "owner candidate"})`),
    ...(testing?.gates ?? []).map((gate) => `matlas tests run --gate ${gate.id}`),
  ]);
  section("Evidence limits", "/limitations", report.limitations.map((item) => typeof item === "string" ? item : [location(item), item.reason ?? ("message" in item ? item.message : undefined)].filter(Boolean).join("  ")));
  const anchors = [selected?.qualifiedName ?? report.query.target, ...graph.symbols.map((item) => item.name)];
  lines.push("", `CodeGraph query for tracing calls: ${[...new Set(anchors.filter(Boolean))].slice(0, 6).join(" ")}`);
  return lines.join("\n");
}

export async function runContextCommand({ root, forwarded, format = "text", full = false, write }: CommandOptions & { full?: boolean }): Promise<CommandResult> {
  const query = queryArguments(forwarded);
  try {
    const reportValue: unknown = await getAgentContextTyped({ root, ...query });
    if (!isContextResult(reportValue)) throw new TypeError("Context provider returned an invalid context DTO.");
    const report = reportValue;
    if (format === "json") writeJson(write, report);
    else write(contextText(report, full));
    return { ok: report.status === "resolved", command: "context", diagnostics: [], errors: [], context: report };
  } catch (error) {
    const errors = [{ stage: "context", ...commandError(error, "CONTEXT_ERROR") }];
    if (format === "json") writeJson(write, { apiVersion: "monoatlas.agent-context/v1", status: "error", errors });
    else write(`ERROR ${errors[0].code}\n${errors[0].message}`);
    return { ok: false, command: "context", errors, diagnostics: [] };
  }
}
