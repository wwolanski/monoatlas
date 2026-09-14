import { realpathSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { getRuleControl, isRuleExcepted } from "#src/config/rule-controls.js";
import { loadConfig } from "#src/config/load-config.js";
import { loadWorkspaceCustomization } from "#src/workspace/workspace.js";
import { resolveRepositoryRoot } from "#src/workspace/repository-root.js";

function checkLabel(check, index) {
  if (check && typeof check.name === "string" && check.name.trim() !== "") {
    return `"${check.name}"`;
  }
  return `at index ${index}`;
}

export function validateExtensionChecks(checks = []) {
  if (!Array.isArray(checks)) {
    throw new TypeError("RepoAtlas extension.checks must be an array.");
  }

  const names = new Set();
  return checks.map((check, index) => {
    if (!check || typeof check !== "object" || Array.isArray(check)) {
      throw new TypeError(
        `Invalid RepoAtlas extension check ${checkLabel(check, index)}: expected an object with name and run.`,
      );
    }
    if (typeof check.name !== "string" || check.name.trim() === "") {
      throw new TypeError(
        `Invalid RepoAtlas extension check at index ${index}: name must be a non-empty string.`,
      );
    }
    if (typeof check.ruleId !== "string" || check.ruleId.trim() === "") {
      throw new TypeError(
        `Invalid RepoAtlas extension check ${checkLabel(check, index)}: ruleId must be a non-empty string.`,
      );
    }
    if (typeof check.run !== "function") {
      throw new TypeError(
        `Invalid RepoAtlas extension check ${checkLabel(check, index)}: run must be a function.`,
      );
    }
    if (names.has(check.name)) {
      throw new TypeError(
        `Invalid RepoAtlas extension check "${check.name}": names must be unique.`,
      );
    }
    names.add(check.name);
    return check;
  });
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function failureOutput(check, output) {
  const detail = output === undefined || output === "" ? "" : `: ${output}`;
  return `Extension check "${check.name}" failed${detail}`;
}

/**
 * Execute one repository-owned check and normalize its result for the CLI.
 * A check succeeds when it returns true or undefined. A false result, or an
 * object with ok:false, is reported as a failed check.
 */
export async function runExtensionCheck(check, context) {
  validateExtensionChecks([check]);

  const runContext = context ?? {};
  const root = resolveRepositoryRoot(runContext.root ?? process.cwd());
  const ruleControls = runContext.ruleControls ?? {};
  const control = getRuleControl(ruleControls, check.ruleId);
  const isExcepted = (file) =>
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
    return { ok: false, output: failureOutput(check, errorMessage(error)) };
  }

  if (result === false || (result && result.ok === false)) {
    const output = result && typeof result === "object" ? result.output : undefined;
    return { ok: false, output: failureOutput(check, output) };
  }

  return { ok: true };
}

function isDirectExecution() {
  return (
    process.argv[1] &&
    import.meta.url ===
      pathToFileURL(realpathSync(path.resolve(process.argv[1]))).href
  );
}

async function runDirect() {
  const checkName = process.argv[2];
  if (!checkName) {
    throw new Error("An extension check name is required.");
  }

  const root = resolveRepositoryRoot(process.cwd());
  const workspace = await loadWorkspaceCustomization(root);
  const config = loadConfig(root);
  const checks = validateExtensionChecks(workspace.extension.checks);
  const check = checks.find((candidate) => candidate.name === checkName);
  if (!check) {
    throw new Error(`Unknown RepoAtlas extension check "${checkName}".`);
  }

  const result = await runExtensionCheck(check, {
    root,
    configPath: workspace.configPath,
    ruleControls: config.rules,
  });
  if (!result.ok) {
    process.stderr.write(`${result.output}\n`);
    process.exitCode = 1;
  }
}

if (isDirectExecution()) {
  runDirect().catch((error) => {
    console.error(
      `Extension check runner failed: ${errorMessage(error)}`,
    );
    process.exitCode = 1;
  });
}
