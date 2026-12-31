import fs from "node:fs";
import path from "node:path";

import { compareAnalysisReports } from "@monoatlas/analyzer";

import type { CliResult, CommandOptions } from "#cli/cli-contract.types.js";
import { commandError } from "#cli/command-error.js";
import { isRecord } from "#cli/presentation/json-view.js";
import { writeJson } from "#cli/presentation/write-json.js";

const apiVersion = "monoatlas.analysis-comparison/v1";

interface Entry {
  before?: Entry;
  after?: Entry;
  location?: { file?: string; path?: string };
  path?: string;
  ruleId?: string;
  id?: string;
  specifier?: string;
  command?: string;
  executor?: unknown;
  message?: string;
  title?: string;
  description?: string;
}
interface Section {
  status?: string;
  introduced?: Entry[];
  resolved?: Entry[];
  changed?: Entry[];
  unchangedCount?: number;
  uncertain?: { introduced?: number; resolved?: number };
  qualifications?: readonly { finding: Entry; status: string; reasons: readonly string[] }[];
}
interface Budget { remaining: number; omitted: number }
interface Comparison {
  status: string;
  findings?: Section;
  policyChanges?: Section & { configurationChanged?: boolean; beforeFingerprint?: string; afterFingerprint?: string };
  dependencies?: Section;
  publicContracts?: Section;
  verification?: Section & {
    completedRulePathsByOwner?: { owners: readonly { owner: unknown; sharedCount: number; addedCount: number; lostCount: number; unknownExecution: { before: number; after: number }; unknownBindings: { before: number | null; after: number | null } }[]; unbound: { before: number; after: number }; unboundUnknownExecution: { before: number; after: number }; unboundUnknownBindings: { before: number | null; after: number | null } };
    completedRulePaths?: { sharedCount: number; addedCount: number; lost: readonly { ruleId: string; path: string }[] };
  };
  validation?: { status: string; before?: { field: string; message: string }[]; after?: { field: string; message: string }[] };
  limitations?: (string | { message?: string; code?: string })[];
  freshness?: { before?: { status: string }; after?: { status: string }; toolchain?: { status: string; versionsChanged: boolean | null; locationsChanged: boolean | null } };
}

function appendVerificationSummary(lines: string[], verification: Comparison["verification"]) {
  const pairs = verification?.completedRulePaths;
  if (pairs) {
    lines.push(`Completed rule/path pairs: ${pairs.sharedCount} shared, ${pairs.addedCount} added, ${pairs.lost.length} lost`);
    for (const { ruleId, path } of pairs.lost.slice(0, 5)) lines.push(`No longer completed: ${ruleId} ${path}`);
    if (pairs.lost.length > 5) lines.push("See verification.completedRulePaths.lost in JSON for the complete list.");
  }
  const owners = verification?.completedRulePathsByOwner;
  if (owners) {
    for (const entry of owners.owners.slice(0, 20)) lines.push(`Completed rule/path pairs for ${JSON.stringify(entry.owner)}: ${entry.sharedCount} shared, ${entry.addedCount} added, ${entry.lostCount} lost; unknown execution before ${entry.unknownExecution.before}, after ${entry.unknownExecution.after}; unknown bindings before ${entry.unknownBindings.before ?? "unavailable"}, after ${entry.unknownBindings.after ?? "unavailable"}`);
    if (owners.owners.length > 20) lines.push(`Additional owner summaries omitted: ${owners.owners.length - 20}; see verification.completedRulePathsByOwner.owners in JSON.`);
    lines.push(`Completed rule/path pairs without explicit owner: before ${owners.unbound.before}, after ${owners.unbound.after}`);
    lines.push(`Unknown execution without explicit owner: before ${owners.unboundUnknownExecution.before}, after ${owners.unboundUnknownExecution.after}; unknown bindings: before ${owners.unboundUnknownBindings.before ?? "unavailable"}, after ${owners.unboundUnknownBindings.after ?? "unavailable"}`);
  }
}

function appendFindingQualifications(lines: string[], findings: Section) {
  for (const qualification of (findings.qualifications ?? []).slice(0, 20)) {
    const finding = qualification.finding;
    const description = qualification.status === "removed-in-observed-scope" ? "Violation removed in the observed scope" : qualification.status;
    lines.push(`Finding qualification: ${finding.ruleId ?? "unknown"} ${finding.location?.file ?? finding.path ?? "unknown"}: ${description}${qualification.reasons.length ? ` — ${qualification.reasons.join(" ")}` : ""}`);
  }
  if ((findings.qualifications?.length ?? 0) > 20) lines.push("Additional finding qualifications are available in JSON.");
}

function textReport(result: Comparison) {
  const findings = result.findings ?? {};
  const detailBudget = { remaining: 20, omitted: 0 };
  const lines = [
    `MonoAtlas change review — ${result.status}`,
    `Findings: ${findings.status ?? "unknown"}; ${findings.introduced?.length ?? 0} introduced, ${findings.resolved?.length ?? 0} resolved, ${findings.changed?.length ?? 0} changed, ${findings.unchangedCount ?? 0} unchanged`,
  ];
  if (findings.status === "partial") {
    lines.push(`Directional findings uncertain: ${findings.uncertain?.introduced ?? 0} introduced, ${findings.uncertain?.resolved ?? 0} resolved`);
  }

  appendFindingQualifications(lines, findings);
  appendVerificationSummary(lines, result.verification);
  appendDetails(lines, "Finding", findings, detailBudget);
  const policyChanges = result.policyChanges ?? {};
  if (policyChanges.configurationChanged) {
    lines.push(`Configuration fingerprint: ${policyChanges.beforeFingerprint} -> ${policyChanges.afterFingerprint}`);
  }
  appendChanges(lines, "Policy", policyChanges, detailBudget);
  appendChanges(lines, "Dependency", result.dependencies, detailBudget);
  appendChanges(lines, "Public contract", result.publicContracts, detailBudget);
  appendChanges(lines, "Verification", result.verification, detailBudget);
  if (result.validation?.status === "invalid") {
    for (const [side, issues] of Object.entries({ before: result.validation.before, after: result.validation.after })) {
      for (const issue of issues ?? []) lines.push(`Invalid ${side} report: ${issue.field} ${issue.message}`);
    }
  }
  for (const limitation of result.limitations ?? []) {
    lines.push(`Limitation: ${typeof limitation === "string" ? limitation : limitation.message ?? limitation.code ?? JSON.stringify(limitation)}`);
  }
  if (result.freshness?.toolchain) lines.push(`Toolchain: ${result.freshness.toolchain.status}; recorded versions changed: ${result.freshness.toolchain.versionsChanged ?? "unknown"}; recorded locations changed: ${result.freshness.toolchain.locationsChanged ?? "unknown"}`);
  if (result.freshness?.before || result.freshness?.after) {
    lines.push(`Freshness: before ${result.freshness.before?.status ?? "unknown"}, after ${result.freshness.after?.status ?? "unknown"}`);
  }
  if (detailBudget.omitted > 0) lines.push(`Additional change details omitted: ${detailBudget.omitted}`);
  return lines.join("\n");
}

function appendChanges(lines: string[], label: string, section: Section = {}, budget: Budget) {
  const introduced = section.introduced ?? [];
  const resolved = section.resolved ?? [];
  const changed = section.changed ?? [];
  lines.push(`${label}: ${section.status ?? "unknown"}; ${introduced.length} introduced, ${resolved.length} resolved, ${changed.length} changed, ${section.unchangedCount ?? 0} unchanged`);
  appendDetails(lines, label, section, budget);
}

function appendDetails(lines: string[], label: string, section: Section, budget: Budget) {
  for (const kind of ["introduced", "resolved", "changed"] as const) {
    for (const entry of section[kind] ?? []) {
      if (budget.remaining === 0) {
        budget.omitted += 1;
        continue;
      }
      budget.remaining -= 1;
      const value = kind === "resolved" ? entry : entry.after ?? entry;
      const location = value.location?.file ?? value.location?.path ?? value.path ?? "repository";
      const identity = value.ruleId ?? value.id ?? value.specifier ?? value.command ?? (typeof value.executor === "string" ? value.executor : "change");
      const description = value.message ?? value.title ?? value.description ?? "";
      const detail = kind === "changed" ? formatFieldChanges(entry.before, entry.after) : "";
      lines.push(`${label} ${kind}: ${location} ${identity}${description ? ` — ${description}` : ""}${detail ? `; ${detail}` : ""}`);
    }
  }
}

function formatFieldChanges(before: unknown, after: unknown) {
  const changes: string[] = [];
  function visit(previous: unknown, next: unknown, field: string) {
    if (JSON.stringify(previous) === JSON.stringify(next)) return;
    if (isRecord(previous) && isRecord(next) && !Array.isArray(previous) && !Array.isArray(next)) {
      for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
        visit(previous[key], next[key], field ? `${field}.${key}` : key);
        if (changes.length >= 6) return;
      }
      return;
    }
    changes.push(`${field || "value"} ${formatValue(previous)} → ${formatValue(next)}`);
  }
  visit(before, after, "");
  return changes.join(", ");
}

function formatValue(value: unknown) {
  if (Array.isArray(value)) {
    const displayed = value.slice(0, 4).map((entry) => JSON.stringify(entry));
    if (value.length > displayed.length) displayed.push(`+${value.length - displayed.length} more`);
    return `[${displayed.join(", ")}]`;
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (value && typeof value === "object") return `{${Object.keys(value).length} fields}`;
  return String(value);
}

function readReport(root: string, target: string, label: string): unknown {
  const filename = path.resolve(root, target);
  let contents;
  try {
    contents = fs.readFileSync(filename, "utf8");
  } catch (error) {
    throw new Error(`Unable to read ${label} report "${target}": ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  try {
    return JSON.parse(contents);
  } catch (error) {
    throw new Error(`${label} report "${target}" is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

/** Compare two saved analysis reports to review the effects of a code change. */
export function runReviewCommand({ root, forwarded, format = "text", write }: CommandOptions): CliResult & Record<string, unknown> {
  if (forwarded.length !== 2 || forwarded.some((argument) => argument.startsWith("-"))) {
    throw new Error("Usage: matlas review <before.json> <after.json> [--format json|text]");
  }

  try {
    const before = readReport(root, forwarded[0], "before");
    const after = readReport(root, forwarded[1], "after");
    const result = compareAnalysisReports(before, after);
    if (format === "text") write(textReport(result));
    else writeJson(write, result);
    const errors = result.validation?.status === "invalid"
      ? [...(result.validation.before ?? []), ...(result.validation.after ?? [])]
      : [];
    return { ok: result.status !== "invalid", command: "review", diagnostics: [], errors, comparison: result };
  } catch (error) {
    const errors = [{ stage: "review", ...commandError(error, "ANALYSIS_REVIEW_ERROR") }];
    const output = { apiVersion, command: "review", status: "invalid", errors };
    if (format === "text") write(`ERROR ${errors[0].code}\n${errors[0].message}`);
    else writeJson(write, output);
    return { ok: false, command: "review", diagnostics: [], errors };
  }
}
