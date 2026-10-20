import fs from "node:fs";
import path from "node:path";
import { applyRepositoryChangePlan } from "@repoatlas/analyzer";
import { recoverRepositoryChangePlan } from "@repoatlas/analyzer/workspace";
function readPlan(root, target) {
  try {
    return JSON.parse(fs.readFileSync(path.resolve(root, target), "utf8"));
  } catch (error) {
    error.code ??= error instanceof SyntaxError ? "INVALID_PLAN_JSON" : "PLAN_INPUT_ERROR";
    throw error;
  }
}

function textResult(label, result) {
  const mode = label === "recovery" ? "recovery" : "apply";
  const lines = [`RepoAtlas ${label}: ${result.status}`, `Plan: ${result.planId ?? "unknown"}`, `Root: ${result.root}`, `Mode: ${result.dryRun ? `dry-run ${mode}` : mode}`];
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

export async function runApplyCommand({ command, root, repositoryRoot, forwarded, format = "json", write }) {
  let target;
  let dryRun = false;
  for (let index = 0; index < forwarded.length; index += 1) {
    const argument = forwarded[index];
    if (argument === "--dry-run") {
      if (dryRun) throw new Error("--dry-run can only be supplied once.");
      dryRun = true;
    } else if (!argument.startsWith("-") && target === undefined) target = argument;
    else throw new Error(`Usage: repoatlas ${command} <plan.json> [--dry-run] [--format json|text]`);
  }
  if (!target) throw new Error(`repoatlas ${command} requires a plan JSON path. Run \`repoatlas ${command} --help\`.`);

  const label = command === "apply" ? "application" : "recovery";
  const apiVersion = command === "apply" ? "repoatlas.plan-application/v1" : "repoatlas.plan-recovery/v1";
  let result;
  try {
    const plan = readPlan(root, target);
    if (command === "apply") {
      result = await applyRepositoryChangePlan({ root: repositoryRoot, plan, dryRun });
    } else {
      result = recoverRepositoryChangePlan({ root: repositoryRoot, plan, dryRun });
    }
  } catch (error) {
    const errors = [{ code: error.code ?? "PLAN_APPLICATION_ERROR", message: error.message }];
    const output = { apiVersion, ok: false, status: "failed", planId: null, root: repositoryRoot, dryRun, issues: [], verification: { status: "not-run", diagnostics: [], errors, summary: "Plan processing failed before verification." } };
    write(format === "json" ? JSON.stringify(output) : `ERROR ${errors[0].code}\n${errors[0].message}`);
    return { ok: false, command, diagnostics: [], errors, [label]: output };
  }

  const output = { apiVersion, ...result };
  write(format === "json" ? JSON.stringify(output) : textResult(label, output));
  return { ok: output.ok, command, diagnostics: output.verification?.diagnostics ?? [], errors: output.verification?.errors ?? [], [label]: output };
}
