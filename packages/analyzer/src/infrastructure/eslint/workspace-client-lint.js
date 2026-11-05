import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { eslintSuppressionErrors, excludeSuppressedEslintEvidence } from "#src/infrastructure/eslint/result-integrity.js";

const require = createRequire(import.meta.url);
const ESLINT_URL = pathToFileURL(require.resolve("eslint")).href;
const CREATE_CONFIG_URL = new URL("./create-config.js", import.meta.url).href;
const OBSERVATION_URL = new URL("./execution-observation.js", import.meta.url).href;
const DIAGNOSTICS_URL = new URL("./lint-diagnostics.js", import.meta.url).href;
const EXTENSION_LOADER_URL = new URL("../extensions/load-extension.js", import.meta.url).href;

const ESLINT_WORKER = `
import fs from "node:fs";
const { ESLint } = await import(process.env.REPOATLAS_ESLINT_URL);
const input = JSON.parse(fs.readFileSync(0, "utf8"));
const { createConfig } = await import(process.env.REPOATLAS_CREATE_CONFIG_URL);
const { drainRuleObservations } = await import(process.env.REPOATLAS_OBSERVATION_URL);
const { lintDiagnostics } = await import(process.env.REPOATLAS_DIAGNOSTICS_URL);
const { lintMessageRegistry, mergeRuleRegistries } = await import(process.env.REPOATLAS_REGISTRY_URL);
const { loadWorkspaceCustomization } = await import(process.env.REPOATLAS_EXTENSION_LOADER_URL);
const customization = await loadWorkspaceCustomization(input.root);
const extension = customization.extension;
const eslint = new ESLint({ cwd: input.root, overrideConfig: createConfig({ config: input.config,
  applicationId: input.applicationId, packageId: input.packageId, typescriptProject: input.typescriptProject,
  extension, clientRuntime: input.clientRuntime, packageRuntime: input.packageRuntime }),
  overrideConfigFile: true, allowInlineConfig: false });
const results = await eslint.lintFiles(input.files);
const registry = mergeRuleRegistries(lintMessageRegistry, extension.registry);
const app = input.applicationId ? input.config.model.applications.find(({ id }) => id === input.applicationId) : null;
const ruleControls = { ...input.config.tooling.rules, ...(app?.rules ?? {}) };
const diagnostics = lintDiagnostics(results, { kind: "eslint", root: input.root, registry, ruleControls });
process.stdout.write(JSON.stringify({ results, diagnostics, execution: drainRuleObservations() }));
`;

function runChild({ root, config, files, timeoutMs, clientRuntime, packageRuntime, applicationId, packageId, typescriptProject }) {
  if (!files.length) return { results: [], execution: [], errors: [] };
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", ESLINT_WORKER], {
    cwd: root,
    encoding: "utf8",
    input: JSON.stringify({ root, config, files, clientRuntime, packageRuntime, applicationId, packageId, typescriptProject }),
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
    env: {
      ...process.env,
      REPOATLAS_ESLINT_URL: ESLINT_URL,
      REPOATLAS_CREATE_CONFIG_URL: CREATE_CONFIG_URL,
      REPOATLAS_OBSERVATION_URL: OBSERVATION_URL,
      REPOATLAS_DIAGNOSTICS_URL: DIAGNOSTICS_URL,
      REPOATLAS_EXTENSION_LOADER_URL: EXTENSION_LOADER_URL,
      REPOATLAS_REGISTRY_URL: new URL("../../domain/rules/registry/index.js", import.meta.url).href,
      REPOATLAS_RECORD_ESLINT_EVIDENCE: "1",
    },
  });
  if (result.error) {
    const timedOut = result.error.code === "ETIMEDOUT";
    return { results: [], execution: [], errors: [timedOut ? `ESLint exceeded ${timeoutMs} ms.` : result.error.message] };
  }
  if (result.status !== 0) {
    return { results: [], execution: [], errors: [result.stderr?.trim() || `ESLint worker exited with status ${result.status}.`] };
  }
  try {
    const payload = JSON.parse(result.stdout);
    if (!Array.isArray(payload.results) || !Array.isArray(payload.execution)) throw new TypeError("Invalid ESLint worker payload.");
    return { results: payload.results, diagnostics: payload.diagnostics ?? [], execution: payload.execution, errors: [] };
  } catch (error) {
    return { results: [], execution: [], errors: [`Could not read ESLint results: ${error.message}`] };
  }
}

/** Run one owner's files through RepoAtlas ESLint and normalize diagnostics/evidence. */
export function runWorkspaceClientLint({ root, config, files, timeoutMs, applicationId, packageId, typescriptProject,
  clientRuntime = true, packageRuntime = null }) {
  const child = runChild({ root, config, files, timeoutMs, applicationId, packageId, typescriptProject, clientRuntime, packageRuntime });
  const parserErrors = child.results.flatMap((file) => (file.messages ?? [])
    .filter((message) => message.fatal === true)
    .map((message) => `${file.filePath}${Number.isInteger(message.line) ? `:${message.line}${Number.isInteger(message.column) ? `:${message.column}` : ""}` : ""}: ${message.message}`));
  const errors = [...child.errors, ...parserErrors, ...eslintSuppressionErrors(child.results, root)];
  const results = parserErrors.length
    ? child.results.filter((file) => !(file.messages ?? []).some((message) => message.fatal === true))
    : child.results;
  const diagnostics = parserErrors.length ? [] : child.diagnostics ?? [];
  return { diagnostics, errors, execution: excludeSuppressedEslintEvidence(results, child.execution, root), paths: results
    .filter((file) => typeof file.filePath === "string")
    .map((file) => path.resolve(file.filePath)) };
}
