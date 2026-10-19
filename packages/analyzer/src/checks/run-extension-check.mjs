import { loadConfig } from "#src/config/load-config.js";
import { loadWorkspaceCustomization } from "#src/workspace/workspace.js";
import { resolveRepositoryRoot } from "#src/workspace/repository-root.js";
import { runExtensionCheck, validateExtensionChecks } from "#src/checks/extension-check.js";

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

runDirect().catch((error) => {
  console.error(`Extension check runner failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
