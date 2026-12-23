import { isJsonObject } from "#src/features/analysis/infrastructure/json/json-object.js";
import { isRuleExcepted, resolveRepositoryRoot } from "#src/features/repository/index.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import type { defineRepoExtension } from "#src/features/rules/validation.js";
import type { ExtensionSelection } from "#src/features/rules/validation.js";

type Check = ReturnType<typeof defineRepoExtension>["checks"][number];
interface CheckContext {
  root?: string;
  configPath?: string;
  ruleControls?: Readonly<Record<string, unknown>>;
  observations?: Map<string, unknown>;
  selection?: ExtensionSelection;
}
type Result = { ok: true; error?: never } | { ok: false; output: string; error?: true };

function isCheck(check: Record<string, unknown>): check is Check {
  return typeof check.name === "string" && typeof check.ruleId === "string" && typeof check.run === "function";
}

function checkLabel(check: unknown, index: number) {
  if (check && typeof check === "object" && "name" in check && typeof check.name === "string" && check.name.trim() !== "") {
    return `"${check.name}"`;
  }
  return `at index ${index}`;
}

export function validateExtensionChecks(checks: unknown = []): Check[] {
  if (!Array.isArray(checks)) {
    throw new TypeError("MonoAtlas extension.checks must be an array.");
  }

  const names = new Set<string>();
  return checks.map((check: unknown, index): Check => {
    if (!isJsonObject(check)) {
      throw new TypeError(
        `Invalid MonoAtlas extension check ${checkLabel(check, index)}: expected an object with name and run.`,
      );
    }
    if (typeof check.name !== "string" || check.name.trim() === "") {
      throw new TypeError(
        `Invalid MonoAtlas extension check at index ${index}: name must be a non-empty string.`,
      );
    }
    if (typeof check.ruleId !== "string" || check.ruleId.trim() === "") {
      throw new TypeError(
        `Invalid MonoAtlas extension check ${checkLabel(check, index)}: ruleId must be a non-empty string.`,
      );
    }
    if (!isCheck(check)) {
      throw new TypeError(
        `Invalid MonoAtlas extension check ${checkLabel(check, index)}: run must be a function.`,
      );
    }
    if (names.has(check.name)) {
      throw new TypeError(
        `Invalid MonoAtlas extension check "${check.name}": names must be unique.`,
      );
    }
    names.add(check.name);
    return check;
  });
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function failureOutput(check: Check, output: unknown) {
  const detail = output === undefined || output === "" ? "" : `: ${errorMessage(output)}`;
  return `Extension check "${check.name}" failed${detail}`;
}

/**
 * Execute one repository-owned check and normalize its result for the CLI.
 * A check succeeds when it returns true or undefined. A false result, or an
 * object with ok:false, is reported as a failed check.
 */
export async function runExtensionCheck(check: Check, context?: CheckContext): Promise<Result> {
  validateExtensionChecks([check]);

  const runContext = context ?? {};
  const root = resolveRepositoryRoot(runContext.root ?? process.cwd());
  const ruleControls = runContext.ruleControls ?? {};
  const control = getRuleControl(ruleControls, check.ruleId);
  const isExcepted = (file: string) =>
    isRuleExcepted(ruleControls, check.ruleId, file, { root });

  let result;
  try {
    result = await check.run({
      ...runContext,
      root,
      control,
      isExcepted,
    });
  } catch (error) {
    return { ok: false, error: true, output: failureOutput(check, errorMessage(error)) };
  }

  if (result === false || (result && typeof result === "object" && "ok" in result && result.ok === false)) {
    const output = result && typeof result === "object" && "output" in result ? result.output : undefined;
    return { ok: false, output: failureOutput(check, output) };
  }

  return { ok: true };
}
