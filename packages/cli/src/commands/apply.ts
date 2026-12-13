import fs from "node:fs";
import path from "node:path";

import { applyRepositoryChangePlan } from "@monoatlas/analyzer";
import { recoverRepositoryChangePlan } from "@monoatlas/analyzer/workspace";

import type { CommandOptions } from "#cli/cli-contract.js";
import { commandError } from "#cli/command-error.js";
import { relativeReportPath } from "#cli/presentation/command-output.js";
import { isRecord } from "#cli/presentation/json-view.js";
import { writeJson } from "#cli/presentation/write-json.js";

interface CommandResult { ok: boolean; command: string; diagnostics: unknown[]; errors: unknown[]; [key: string]: unknown }

function readPlan(root: string, target: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(path.resolve(root, target), "utf8"));
  } catch (error) {
    if (error instanceof Error && !("code" in error)) {
      Object.assign(error, { code: error instanceof SyntaxError ? "INVALID_PLAN_JSON" : "PLAN_INPUT_ERROR" });
    }
    throw error;
  }
}

interface ApplyResult {
  status: string;
  ok: boolean;
  root: string;
  dryRun?: boolean;
  planId?: string | null;
  issues?: { code: string; path?: string; message: string }[];
  verification?: {
    status: string;
    reason?: string;
    tasks?: { code: string; path?: string; field?: string; message: string }[];
    summary?: { problems?: number; errors?: number; warnings?: number; info?: number } | null;
    diagnostics?: { severity?: string; ruleId?: string; message: string }[];
    errors?: { message: string }[];
  } | null;
}

function textResult(label: string, result: ApplyResult) {
  const mode = label === "recovery" ? "recovery" : "apply";
  const lines = [`MonoAtlas ${label}: ${result.status}`, `Plan: ${result.planId ?? "unknown"}`, `Root: ${result.root}`, `Mode: ${result.dryRun ? `dry-run ${mode}` : mode}`];
  for (const issue of result.issues ?? []) lines.push(`${issue.code}${issue.path ? ` ${issue.path}` : ""}: ${issue.message}`);
  const verification = result.verification;
  if (verification) {
    lines.push(`Verification: ${verification.status}`);
    if (verification.reason) lines.push(`Verification reason: ${verification.reason}`);
    for (const task of verification.tasks ?? []) {
      lines.push(`Manual task: ${task.code} ${task.path ?? task.field ?? ""} — ${task.message}`);
    }
    if (verification.summary) {
      const { problems, errors, warnings, info } = verification.summary;
      lines.push(typeof problems === "number"
        ? `Check summary: ${problems} problem${problems === 1 ? "" : "s"} (${errors} errors, ${warnings} warnings, ${info} info)`
        : `Check summary: ${JSON.stringify(verification.summary)}`);
    }
    if (verification.status === "failed") {
      for (const diagnostic of verification.diagnostics ?? []) {
        lines.push(`${diagnostic.severity ?? "diagnostic"} ${diagnostic.ruleId ?? ""}: ${diagnostic.message}`.trim());
      }
    }
    for (const error of verification.errors ?? []) lines.push(`Verification error: ${error.message ?? error}`);
  }
  return lines.join("\n");
}

export async function runApplyCommand({ command, root, repositoryRoot, reportPath, forwarded, format = "json", write }: CommandOptions & {
  command: string; repositoryRoot: string; reportPath?: string;
}): Promise<CommandResult> {
  let target;
  let dryRun = false;
  for (let index = 0; index < forwarded.length; index += 1) {
    const argument = forwarded[index];
    if (argument === "--dry-run") {
      if (dryRun) throw new Error("--dry-run can only be supplied once.");
      dryRun = true;
    } else if (!argument.startsWith("-") && target === undefined) target = argument;
    else throw new Error(`Usage: matlas ${command} <plan.json> [--dry-run] [--format json|text]`);
  }
  if (!target) throw new Error(`matlas ${command} requires a plan JSON path. Run \`matlas ${command} --help\`.`);

  const label = command === "apply" ? "application" : "recovery";
  const apiVersion = command === "apply" ? "monoatlas.plan-application/v1" : "monoatlas.plan-recovery/v1";
  let result: ApplyResult;
  try {
    const plan = readPlan(root, target);
    if (reportPath && !dryRun) {
      const relative = relativeReportPath(reportPath, repositoryRoot);
      if (relative !== undefined && (relative.startsWith(".monoatlas/changes/") ||
          isRecord(plan) && Array.isArray(plan.operations) && plan.operations.some((operation: unknown) =>
            isRecord(operation) && (operation.path === relative || operation.to === relative)))) {
        throw Object.assign(new Error(`--output conflicts with a plan or recovery path: ${relative}`), { code: "OUTPUT_CONFLICT" });
      }
    }
    if (command === "apply") {
      const applied: unknown = await applyRepositoryChangePlan({ root: repositoryRoot, plan, dryRun });
      result = applied as ApplyResult;
    } else {
      const recovered: unknown = recoverRepositoryChangePlan({ root: repositoryRoot, plan, dryRun });
      result = recovered as ApplyResult;
    }
  } catch (error) {
    const errors = [commandError(error, "PLAN_APPLICATION_ERROR")];
    if (errors[0].code === "OUTPUT_CONFLICT") throw error;
    const output = { apiVersion, ok: false, status: "failed", planId: null, root: repositoryRoot, dryRun, issues: [], verification: { status: "not-run", diagnostics: [], errors, summary: "Plan processing failed before verification." } };
    if (format === "json") writeJson(write, output);
    else write(`ERROR ${errors[0].code}\n${errors[0].message}`);
    return { ok: false, command, diagnostics: [], errors, [label]: output };
  }

  const output = { apiVersion, ...result };
  if (format === "json") writeJson(write, output);
  else write(textResult(label, output));
  return { ok: output.ok, command, diagnostics: output.verification?.diagnostics ?? [], errors: output.verification?.errors ?? [], [label]: output };
}
