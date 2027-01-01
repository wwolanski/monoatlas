import fs from "node:fs";
import path from "node:path";

import { planRepositoryChange, validateRepositoryChangePlan, saveRepositoryChangePlan } from "@monoatlas/analyzer/workspace";

import { isChangePlan } from "#cli/change-plan-input.js";
import type { CommandOptions } from "#cli/cli-contract.types.js";
import { commandError } from "#cli/command-error.js";
import { resolveReportPath } from "#cli/presentation/command-output.js";
import { comparisonText } from "#cli/presentation/decision-preview.js";
import { isRecord } from "#cli/presentation/json-view.js";
import { portsAndAdaptersText } from "#cli/presentation/ports-and-adapters.js";
import { writeJson } from "#cli/presentation/write-json.js";

interface CommandResult { ok: boolean; command: string; diagnostics: unknown[]; errors: unknown[]; [key: string]: unknown }

type Plan = ReturnType<typeof planRepositoryChange>;
interface DisplayPlan extends Plan {
  tasks: (Omit<Plan["tasks"][number], "locations"> & {
    field?: string;
    locations?: readonly (NonNullable<Plan["tasks"][number]["locations"]>[number] & { kind?: string; role?: string })[];
  })[];
  scope: Plan["scope"] & { owner?: { id?: string } };
  policies: Plan["policies"] & { bindings?: readonly { id: string }[] };
  monorepoChange?: NonNullable<Plan["monorepoChange"]> & { verification?: { commands: readonly string[] } };
  impact: Omit<Plan["impact"], "imports"> & {
    imports: (Plan["impact"]["imports"][number] & { status?: string })[];
  };
  limitations: (Plan["limitations"][number] & { specifier?: string })[];
}

function appendTransitionLines(lines: string[], plan: DisplayPlan): void {
  if (plan.comparison) lines.push(comparisonText(plan.comparison));
  if (plan.contractTransition) {
    lines.push(`Contract transition: ${plan.contractTransition.id}; analysis: not-run`);
    for (const phase of ["before", "after"] as const) for (const location of plan.contractTransition[phase]) {
      lines.push(`  ${phase} ${location.module}: ${location.path} (${location.presence}; ${location.kind})`);
    }
  }
  if (!plan.portTransition) return;
  const transition = plan.portTransition;
  lines.push(`Ports transition: ${transition.direction}; target ports-and-adapters: ${transition.targetEnabled ? "on" : "off"}; semantic migration: requires manual work`);
  lines.push(`Target ports directory: ${transition.targetContract.portsDirectory ?? "not declared"}`);
  for (const boundary of transition.boundaryChanges) lines.push(`Boundary: ${boundary.path} (${boundary.before ? "present before" : "absent before"} -> ${boundary.after ? "present after" : "absent after"})`);
  for (const file of transition.preservedFiles) lines.push(`Preserved feature file: ${file}`);
  for (const dependency of transition.observation.before.imports) lines.push(`Observed feature import: ${dependency.path} -> ${dependency.specifier} (${dependency.status}; target: ${dependency.target ?? "unknown"})`);
  lines.push(...portsAndAdaptersText("Recognized relations before", transition.relations?.before));
  lines.push(...portsAndAdaptersText("Recognized relations under target assessment", transition.relations?.targetAssessment));
  lines.push("Before and after file/import lists show the same current filesystem; the preview performs no migration or semantic verification.");
}

function appendChoiceLines(lines: string[], plan: DisplayPlan): void {
  for (const choice of plan.choices.explicit ?? []) lines.push(`Explicit: ${choice.field}: ${JSON.stringify(choice.before)} -> ${JSON.stringify(choice.after)}`);
  for (const choice of plan.choices.effective) lines.push(`Effective: ${choice.id}: ${choice.before?.value ?? "none"} -> ${choice.after?.value ?? "none"} (module: ${choice.after?.module}; scope: ${choice.after?.scope}; source: ${choice.after?.source})`);
  const choiceEdit = plan.monorepoChange?.architectureChoice;
  if (!choiceEdit) return;
  lines.push(`Declaration: ${choiceEdit.editKeys.join(".")}`);
  const scope = (item: typeof choiceEdit.changed[number]) => `${item.owner.kind}:${item.owner.id}/${item.unit ?? item.scope}`;
  for (const item of choiceEdit.changed) lines.push(`Affected: ${scope(item)} (${JSON.stringify(item.before?.value)} → ${JSON.stringify(item.after?.value)})`);
  for (const item of choiceEdit.overridden) lines.push(`Local override: ${scope(item)}`);
}

function appendPolicyLines(lines: string[], plan: DisplayPlan): void {
  for (const binding of plan.policies.bindings ?? []) lines.push(`Declared policy: ${binding.id} (checks not run)`);
  for (const control of plan.policies.controls) {
    if (!isRecord(control) || typeof control.field !== "string" ||
        typeof control.weakening !== "string" && typeof control.weakening !== "boolean" ||
        !Array.isArray(control.reasons) || !control.reasons.every((reason: unknown) => typeof reason === "string")) {
      throw new TypeError("Missing policy change details.");
    }
    lines.push(`Policy change: ${control.field}; weakening: ${control.weakening}; ${control.reasons.join(", ")}; before: ${JSON.stringify(control.before)}; after: ${JSON.stringify(control.after)}`);
  }
}

function appendImpactLines(lines: string[], plan: DisplayPlan): void {
  for (const entrypoint of plan.impact.publicEntrypoints) lines.push(`Public entrypoint: ${entrypoint}`);
  for (const dependency of plan.impact.imports) lines.push(`Import: ${dependency.path} -> ${dependency.specifier} (${dependency.status}; target: ${dependency.target ?? "unknown"})`);
  for (const consumer of plan.impact.consumers ?? []) lines.push(`Affected consumer: ${consumer}`);
  for (const command of plan.monorepoChange?.verification?.commands ?? []) lines.push(`Verify explicitly: ${command}`);
}

function planText(plan: DisplayPlan) {
  const execution = plan.status === "reviewable"
    ? "Execution: requires an explicit apply command"
    : plan.status === "requires-work"
      ? plan.operations.length ? "Execution: mechanical operations can be applied; semantic tasks remain and verification will not run"
        : "Execution: semantic tasks remain; no mechanical operations to apply"
      : "Execution: unavailable";
  const identity = plan.scope.feature ?? plan.scope.application ?? plan.scope.packageId ?? plan.scope.owner?.id ?? "repository";
  const scopeLabel = plan.scope.kind === "repository" ? `Repository (${plan.scope.path})` :
    `${plan.scope.kind === "feature" ? "Feature" : plan.scope.kind}: ${identity} (${plan.scope.path ?? "declared contract"})`;
  const lines = [`MonoAtlas change plan — ${plan.status}`, `Plan: ${plan.id}`, scopeLabel,
    `${execution}; this is a review document. Checks: not run.`];
  for (const task of plan.tasks) {
    lines.push(`Manual task: ${task.code} ${task.path ?? task.field ?? ""} — ${task.message}`);
    for (const location of task.locations ?? []) {
      const owner = [location.module, location.responsibility].filter(Boolean).join(" ");
      lines.push(`  ${location.phase} ${owner}: ${location.path} (${location.kind ?? "unknown"}; role: ${location.role ?? "unknown"})`);
    }
    for (const file of task.files ?? []) lines.push(`  Review file: ${file}`);
  }
  appendTransitionLines(lines, plan);
  appendChoiceLines(lines, plan);
  for (const operation of plan.operations) {
    const target = operation.configurationFiles?.map(({ path }: { path: string }) => path).join(", ") ?? operation.path;
    lines.push(`Operation: ${operation.kind} ${target}${operation.to ? ` -> ${operation.to}` : ""} (${operation.automatic ? "mechanical" : "manual"}) — ${operation.reason.message ?? operation.reason.code}`);
  }
  appendPolicyLines(lines, plan);
  appendImpactLines(lines, plan);
  for (const blocker of plan.blockers) lines.push(`Blocker: ${blocker.code} ${blocker.path ?? ""} — ${blocker.message}`);
  for (const [field, fingerprint] of Object.entries(plan.fingerprints)) lines.push(`Fingerprint ${field}: ${fingerprint}`);
  for (const condition of plan.preconditions) lines.push(`Precondition: ${condition.path} (${condition.kind})${condition.fingerprint ? ` ${condition.fingerprint}` : ""}`);
  for (const limitation of plan.limitations) lines.push(`Limitation: ${limitation.code} ${limitation.path ?? ""}${limitation.specifier ? ` [specifier: ${JSON.stringify(limitation.specifier)}]` : ""} ${limitation.message ?? ""}`);
  return lines.join("\n");
}

export function runPlanCommand({ command, root, forwarded, format = "json", reportPath, write }: CommandOptions & { command: string; reportPath?: string }): CommandResult {
  let target;
  let save;
  for (let index = 0; index < forwarded.length; index += 1) {
    const argument = forwarded[index];
    if (argument === "--save" || argument.startsWith("--save=")) {
      if (save !== undefined) throw new Error("--save can only be supplied once.");
      save = argument === "--save" ? forwarded[++index] : argument.slice(7);
      if (!save || save.startsWith("-")) throw new Error("--save requires a plan JSON output path.");
    } else if (target === undefined && !argument.startsWith("-")) target = argument;
    else throw new Error(`Usage: matlas ${command} <${command === "plan" ? "request" : "plan"}.json> [--format json|text]${command === "plan" ? " [--save plan.json]" : ""}`);
  }
  if (!target) throw new Error(`matlas ${command} requires a JSON input path. Run \`matlas ${command} --help\`.`);
  if (reportPath && save && fs.existsSync(path.dirname(path.resolve(root, save))) &&
      resolveReportPath(root, save) === reportPath) {
    throw new Error(`--save and --output require different paths: ${reportPath}`);
  }
  try {
    const input: unknown = JSON.parse(fs.readFileSync(path.resolve(root, target), "utf8"));
    if (command === "validate-plan") {
      const validation = validateRepositoryChangePlan({ root, plan: isChangePlan(input) ? input : undefined });
      if (format === "json") writeJson(write, validation);
      else write([`Plan validation: ${validation.valid ? "current" : "invalid"}`, ...validation.issues.map((issue: { code: string; message: string }) => `${issue.code}: ${issue.message}`)].join("\n"));
      return { ok: validation.valid, command, diagnostics: [], errors: validation.issues, validation };
    }
    if (!isRecord(input) || typeof input.kind !== "string") throw new TypeError("A change request must declare its kind.");
    const plan = planRepositoryChange({ root, change: { ...input, kind: input.kind } });
    const saved = save === undefined ? null : saveRepositoryChangePlan({ root, plan, target: save });
    if (format === "json") writeJson(write, plan);
    else write(`${planText(plan)}${saved ? `\nSaved: ${saved.path}` : ""}`);
    return { ok: plan.status !== "blocked", command, diagnostics: [], errors: [], plan, saved };
  } catch (error) {
    const errors = [{ stage: "planning", ...commandError(error, "PLAN_INPUT_ERROR") }];
    if (format === "json") writeJson(write, { apiVersion: "monoatlas.change-plan/v3", command, errors });
    else write(`ERROR ${errors[0].code}\n${errors[0].message}`);
    return { ok: false, command, diagnostics: [], errors };
  }
}
