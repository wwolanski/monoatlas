import path from "node:path";

import { applyRepositoryChangePlan } from "@monoatlas/analyzer";
import { planRepositoryChange, saveRepositoryChangePlan } from "@monoatlas/analyzer/workspace";

import type { CommandOptions } from "#cli/cli-contract.types.js";
import { commandError } from "#cli/command-error.js";
import { relativeReportPath } from "#cli/presentation/command-output.js";
import { writeJson } from "#cli/presentation/write-json.js";

type Choice = "preserve" | "recommended";
interface ParsedOptions { choice: Choice; apply: boolean; save?: string }
interface CommandResult { ok: boolean; command: string; diagnostics: unknown[]; errors: unknown[]; [key: string]: unknown }

export function parseTestingMigrationArguments(forwarded: readonly string[]): ParsedOptions {
  const parsed: ParsedOptions = { choice: "preserve", apply: false };
  let choiceSeen = false;
  for (let index = 0; index < forwarded.length; index += 1) {
    const argument = forwarded[index];
    if (argument === "--apply") {
      if (parsed.apply) throw new TypeError("--apply can only be supplied once.");
      parsed.apply = true;
    } else if (argument === "--profile" || argument.startsWith("--profile=")) {
      if (choiceSeen) throw new TypeError("--profile can only be supplied once.");
      const value = argument === "--profile" ? forwarded[++index] : argument.slice("--profile=".length);
      if (value !== "preserve" && value !== "recommended") {
        throw new TypeError("--profile must be preserve or recommended.");
      }
      parsed.choice = value;
      choiceSeen = true;
    } else if (argument === "--save" || argument.startsWith("--save=")) {
      if (parsed.save !== undefined) throw new TypeError("--save can only be supplied once.");
      const value = argument === "--save" ? forwarded[++index] : argument.slice("--save=".length);
      if (!value || value.startsWith("-")) throw new TypeError("--save requires a new plan JSON path.");
      parsed.save = value;
    } else {
      throw new TypeError(`Unknown matlas tests migrate option "${argument}".`);
    }
  }
  return parsed;
}

function textResult(output: { ok: boolean; status: string; choice: Choice; plan: ReturnType<typeof planRepositoryChange>;
  migration: unknown; agentGuide: unknown; saved: unknown; application: unknown }) {
  const lines = ["MonoAtlas testing-system migration", `Choice: ${output.choice}`,
    `Plan: ${output.status} (${output.plan.id})`, `Execution: ${output.application ? "applied" : output.status === "current" ? "already current" : "preview only"}`];
  const migration = (output.migration ?? {}) as { sourceApiVersion?: string; target?: { apiVersion?: string }; changes?: readonly { path: string; reason: string }[];
    activation?: { newlyActivatedRuleIds?: readonly string[] } };
  lines.push(`Testing system: ${migration.sourceApiVersion ?? "unknown"} -> ${migration.target?.apiVersion ?? "unknown"}`);
  for (const change of migration.changes ?? []) lines.push(`Change: ${change.path} — ${change.reason}`);
  const guide = output.agentGuide as { path?: string; action?: string };
  if (guide?.action) lines.push(`Agent guide: ${guide.action}${guide.path ? ` (${guide.path})` : ""}`);
  const activated = migration.activation?.newlyActivatedRuleIds ?? [];
  if (activated.length) lines.push(`Newly activated rules: ${activated.join(", ")}`);
  const saved = output.saved as { path?: string } | null;
  if (saved?.path) lines.push(`Saved plan: ${saved.path}`);
  if (output.application) lines.push(`Apply result: ${(output.application as { status?: string }).status ?? "completed"}`);
  for (const blocker of output.plan.blockers) lines.push(`Blocker: ${blocker.code} ${blocker.path ?? ""} — ${blocker.message}`);
  return lines.join("\n");
}

export async function runTestingMigrationCommand({ repositoryRoot, forwarded, format = "json", write, reportPath }:
  CommandOptions & { repositoryRoot: string; reportPath?: string }): Promise<CommandResult> {
  let options: ParsedOptions;
  try {
    options = parseTestingMigrationArguments(forwarded);
  } catch (error) {
    const errors = [{ stage: "arguments", ...commandError(error, "TESTING_MIGRATION_ARGUMENT_ERROR") }];
    const result = { apiVersion: "monoatlas.testing-system-migration-command/v1", command: "tests", operation: "migrate",
      ok: false, status: "failed", exitCode: 2, errors };
    if (format === "json") writeJson(write, result);
    else write(`ERROR ${errors[0].code}\n${errors[0].message}`);
    return { ...result, diagnostics: [] };
  }

  try {
    const plan = planRepositoryChange({ root: repositoryRoot, change: { kind: "migrate-testing-system", migrationChoice: options.choice } });
    const outputPath = reportPath ? relativeReportPath(reportPath, repositoryRoot) : undefined;
    const savePath = options.save ? relativeReportPath(path.resolve(repositoryRoot, options.save), repositoryRoot) : undefined;
    const outputAbsolute = reportPath ? path.resolve(reportPath) : undefined;
    const saveAbsolute = options.save ? path.resolve(repositoryRoot, options.save) : undefined;
    if (outputAbsolute && saveAbsolute === outputAbsolute) {
      throw Object.assign(new Error(`--save and --output require different paths: ${outputPath}`), { code: "OUTPUT_CONFLICT" });
    }
    const migrationPaths = new Set(plan.operations.flatMap((operation) => [operation.path, operation.to,
      ...(operation.configurationFiles ?? []).map(({ path: configurationPath }) => configurationPath)]));
    if (outputPath && migrationPaths.has(outputPath)) {
      throw Object.assign(new Error(`--output conflicts with a migration path: ${outputPath}`), { code: "OUTPUT_CONFLICT" });
    }
    if (savePath && migrationPaths.has(savePath)) {
      throw Object.assign(new Error(`--save conflicts with a migration path: ${savePath}`), { code: "OUTPUT_CONFLICT" });
    }
    const saved = options.save === undefined ? null : saveRepositoryChangePlan({ root: repositoryRoot, plan, target: options.save });
    const summary = plan.monorepoChange;
    const migration = summary?.testingSystemMigration ?? null;
    const agentGuide = summary?.agentGuide ?? null;
    const current = migration?.status === "current" && plan.status === "reviewable" && !plan.operations.length &&
      !plan.tasks.length && !plan.blockers.length;
    const application = options.apply && !current ? await applyRepositoryChangePlan({ root: repositoryRoot, plan }) : null;
    const ok = plan.status !== "blocked" && (!application || application.ok);
    const status = current ? "current" : application?.status ?? plan.status;
    const exitCode = plan.status === "blocked" ? 2 : application && !application.ok ? 1 : 0;
    const output = { apiVersion: "monoatlas.testing-system-migration-command/v1", command: "tests", operation: "migrate",
      ok, status, exitCode, choice: options.choice, migration, agentGuide, plan, saved, application };
    if (format === "json") writeJson(write, output);
    else write(textResult({ ok, status, choice: options.choice, plan, migration, agentGuide, saved, application }));
    return { ...output, diagnostics: [], errors: [] };
  } catch (error) {
    const errors = [{ stage: "migration", ...commandError(error, "TESTING_MIGRATION_ERROR") }];
    const output = { apiVersion: "monoatlas.testing-system-migration-command/v1", command: "tests", operation: "migrate",
      ok: false, status: "failed", exitCode: 2, errors };
    if (format === "json") writeJson(write, output);
    else write(`ERROR ${errors[0].code}\n${errors[0].message}`);
    return { ...output, diagnostics: [] };
  }
}
