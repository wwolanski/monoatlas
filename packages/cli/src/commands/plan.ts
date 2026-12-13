import fs from "node:fs";
import path from "node:path";

import { planRepositoryChange, validateRepositoryChangePlan, saveRepositoryChangePlan } from "@monoatlas/analyzer/workspace";

import type { CommandOptions } from "#cli/cli-contract.js";
import { commandError } from "#cli/command-error.js";
import { resolveReportPath } from "#cli/presentation/command-output.js";
import { comparisonText } from "#cli/presentation/decision-preview.js";
import { isRecord } from "#cli/presentation/json-view.js";
import { portsAndAdaptersText } from "#cli/presentation/ports-and-adapters.js";
import { writeJson } from "#cli/presentation/write-json.js";

interface CommandResult { ok: boolean; command: string; diagnostics: unknown[]; errors: unknown[]; [key: string]: unknown }

interface TransitionLocation {
  module: string;
  path: string;
  presence: string;
  kind: string;
}

interface Plan {
  id: string;
  status: string;
  scope: { kind: string; path?: string; feature?: string; application?: string; packageId?: string; owner?: { id?: string } };
  tasks: { code: string; message: string; path?: string; field?: string; locations?: { module: string; responsibility?: string; phase: string; path: string; kind: string; role: string }[]; files?: string[] }[];
  operations: { kind: string; path?: string; to?: string; automatic: boolean; configurationFiles?: { path: string }[]; reason: { message?: string; code: string } }[];
  choices: { explicit?: { field: string; before: unknown; after: unknown }[]; effective: { id: string; before?: { value?: string }; after?: { value?: string; module?: string; scope?: string; source?: string } }[] };
  policies: { bindings?: { id: string }[]; controls: { field: string; weakening: string; reasons: string[]; before: unknown; after: unknown }[] };
  impact: { publicEntrypoints: string[]; imports: { path: string; specifier: string; status: string; target?: string }[]; consumers?: string[] };
  blockers: { code: string; path?: string; message: string }[];
  fingerprints: Record<string, string>;
  preconditions: { path: string; kind: string; fingerprint?: string }[];
  limitations: { code: string; path?: string; specifier?: string; message?: string }[];
  comparison?: Parameters<typeof comparisonText>[0];
  contractTransition?: { id: string; before: TransitionLocation[]; after: TransitionLocation[] };
  monorepoChange?: { verification: { commands: string[] } };
  portTransition?: {
    direction: string;
    targetEnabled: boolean;
    targetContract: { portsDirectory?: string };
    boundaryChanges: { path: string; before: boolean; after: boolean }[];
    preservedFiles: string[];
    observation: { before: { imports: { path: string; specifier: string; status: string; target?: string }[] } };
    relations?: { before?: Parameters<typeof portsAndAdaptersText>[1]; targetAssessment?: Parameters<typeof portsAndAdaptersText>[1] };
  };
}

interface ValidationDto extends Record<string, unknown> { valid: boolean; issues: { code: string; message: string }[] }
interface SavedPlanDto extends Record<string, unknown> { path: string }
type PlanFunction = (input: { root: string; change: unknown }) => unknown;
type ValidateFunction = (input: { root: string; plan: unknown }) => unknown;
type SaveFunction = (input: { root: string; plan: Plan; target: string }) => unknown;

function planRepositoryChangeDto(input: { root: string; change: unknown }): Plan {
  const result: unknown = (planRepositoryChange as PlanFunction)(input);
  if (!isPlan(result)) throw new TypeError("Change planner returned an invalid plan DTO.");
  return result;
}
function validateRepositoryChangePlanDto(input: { root: string; plan: unknown }): ValidationDto {
  const result: unknown = (validateRepositoryChangePlan as ValidateFunction)(input);
  if (!isRecord(result) || typeof result.valid !== "boolean" || !Array.isArray(result.issues) ||
      !result.issues.every((issue: unknown) => isRecord(issue) && typeof issue.code === "string" && typeof issue.message === "string")) {
    throw new TypeError("Plan validator returned an invalid validation DTO.");
  }
  return result as ValidationDto;
}
function saveRepositoryChangePlanDto(input: { root: string; plan: Plan; target: string }): SavedPlanDto {
  const result: unknown = (saveRepositoryChangePlan as SaveFunction)(input);
  if (!isRecord(result) || typeof result.path !== "string") throw new TypeError("Plan saver returned an invalid saved-plan DTO.");
  return result as SavedPlanDto;
}

function isPlan(value: unknown): value is Plan {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.status !== "string" ||
      !isRecord(value.scope) || typeof value.scope.kind !== "string" || !Array.isArray(value.tasks) ||
      !Array.isArray(value.operations) || !isRecord(value.choices) || !Array.isArray(value.choices.effective) ||
      !isRecord(value.policies) || !Array.isArray(value.policies.controls) || !isRecord(value.impact) ||
      !Array.isArray(value.impact.publicEntrypoints) || !Array.isArray(value.impact.imports) ||
      !Array.isArray(value.blockers) || !isRecord(value.fingerprints) || !Array.isArray(value.preconditions) ||
      !Array.isArray(value.limitations)) return false;
  return value.tasks.every((task: unknown) => isRecord(task) && typeof task.code === "string" && typeof task.message === "string") &&
    value.operations.every((operation: unknown) => isRecord(operation) && typeof operation.kind === "string" &&
      typeof operation.automatic === "boolean" && isRecord(operation.reason) && typeof operation.reason.code === "string");
}

function planText(plan: Plan) {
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
      lines.push(`  ${location.phase} ${owner}: ${location.path} (${location.kind}; role: ${location.role})`);
    }
    for (const file of task.files ?? []) lines.push(`  Review file: ${file}`);
  }
  if (plan.comparison) lines.push(comparisonText(plan.comparison));
  if (plan.contractTransition) {
    lines.push(`Contract transition: ${plan.contractTransition.id}; analysis: not-run`);
    for (const phase of ["before", "after"] as const) for (const location of plan.contractTransition[phase]) {
      lines.push(`  ${phase} ${location.module}: ${location.path} (${location.presence}; ${location.kind})`);
    }
  }
  if (plan.portTransition) {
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
  for (const choice of plan.choices.explicit ?? []) lines.push(`Explicit: ${choice.field}: ${JSON.stringify(choice.before)} -> ${JSON.stringify(choice.after)}`);
  for (const choice of plan.choices.effective) lines.push(`Effective: ${choice.id}: ${choice.before?.value ?? "none"} -> ${choice.after?.value ?? "none"} (module: ${choice.after?.module}; scope: ${choice.after?.scope}; source: ${choice.after?.source})`);
  for (const operation of plan.operations) {
    const target = operation.configurationFiles?.map(({ path }: { path: string }) => path).join(", ") ?? operation.path;
    lines.push(`Operation: ${operation.kind} ${target}${operation.to ? ` -> ${operation.to}` : ""} (${operation.automatic ? "mechanical" : "manual"}) — ${operation.reason.message ?? operation.reason.code}`);
  }
  for (const binding of plan.policies.bindings ?? []) lines.push(`Declared policy: ${binding.id} (checks not run)`);
  for (const control of plan.policies.controls) lines.push(`Policy change: ${control.field}; weakening: ${control.weakening}; ${control.reasons.join(", ")}; before: ${JSON.stringify(control.before)}; after: ${JSON.stringify(control.after)}`);
  for (const entrypoint of plan.impact.publicEntrypoints) lines.push(`Public entrypoint: ${entrypoint}`);
  for (const dependency of plan.impact.imports) lines.push(`Import: ${dependency.path} -> ${dependency.specifier} (${dependency.status}; target: ${dependency.target ?? "unknown"})`);
  for (const consumer of plan.impact.consumers ?? []) lines.push(`Affected consumer: ${consumer}`);
  for (const command of plan.monorepoChange?.verification.commands ?? []) lines.push(`Verify explicitly: ${command}`);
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
      const validation = validateRepositoryChangePlanDto({ root, plan: input });
      if (format === "json") writeJson(write, validation);
      else write([`Plan validation: ${validation.valid ? "current" : "invalid"}`, ...validation.issues.map((issue: { code: string; message: string }) => `${issue.code}: ${issue.message}`)].join("\n"));
      return { ok: validation.valid, command, diagnostics: [], errors: validation.issues, validation };
    }
    const plan = planRepositoryChangeDto({ root, change: input });
    const saved = save === undefined ? null : saveRepositoryChangePlanDto({ root, plan, target: save });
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
