import { runExtensionCheck, validateExtensionChecks } from "#src/features/analysis/infrastructure/adapters/out/extensions/extension-check.js";
import { loadWorkspaceCustomization } from "#src/features/analysis/infrastructure/adapters/out/extensions/load-extension.js";
import { loadConfig } from "#src/features/configuration/infrastructure/adapters/out/load-config.js";
import { resolveRepositoryRoot } from "#src/features/repository/infrastructure/adapters/out/repository-root.js";
import { getRuleControl } from "#src/features/rules/domain/rule-controls.js";

const json = process.argv.includes("--format=json");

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
    throw new Error(`Unknown MonoAtlas extension check "${checkName}".`);
  }

  const definition = Object.values(workspace.extension.registry)
    .flatMap((category) => Object.values(category))
    .find((candidate) => candidate.code === check.ruleId);
  const ruleControls = config.tooling.rules;
  const control = getRuleControl(ruleControls, check.ruleId);
  if (!control.enabled) return;
  const severity =
    control.severity ??
    definition?.defaultSeverity ??
    "error";

  const result = await runExtensionCheck(check, {
    root,
    configPath: workspace.configPath,
    ruleControls,
  });
  if (json) {
    console.log(JSON.stringify({
      diagnostics: !result.ok && !result.error ? [{ code: check.ruleId, message: result.output }] : [],
      errors: result.error ? [{ message: result.output }] : [],
    }));
    if (result.error) process.exitCode = 1;
  } else if (!result.ok) {
    process.stderr.write(`${result.output}\n`);
    if (result.error || !["info", "warning"].includes(severity)) process.exitCode = 1;
  }
}

runDirect().catch((error) => {
  const message = `Extension check runner failed: ${error instanceof Error ? error.message : String(error)}`;
  if (json) console.log(JSON.stringify({ diagnostics: [], errors: [{ message }] }));
  else console.error(message);
  process.exitCode = 1;
});
