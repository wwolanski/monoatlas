import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { clearCaches as clearDirectParserCaches } from "@typescript-eslint/parser";
import tseslint from "typescript-eslint";

import { createConfigSession } from "#src/infrastructure/eslint/create-config.js";
import { drainRuleObservations } from "#src/infrastructure/eslint/execution-observation.js";
import { lintDiagnostics } from "#src/infrastructure/eslint/lint-diagnostics.js";
import { lintOwnerFiles } from "#src/infrastructure/eslint/oxlint-runner.js";
import { lintMessageRegistry, mergeRuleRegistries } from "#src/domain/rules/registry/index.js";
import { normalizeRuleControls } from "#src/domain/rules/rule-controls.js";
import { loadWorkspaceCustomization } from "#src/infrastructure/extensions/load-extension.js";

const MAX_RESULT_BYTES = 32 * 1024 * 1024;
const require = createRequire(import.meta.url);
const parser = createRequire(require.resolve("typescript-eslint"))("@typescript-eslint/parser");

async function createRunner({ root, config }) {
  const { extension, entryPath } = await loadWorkspaceCustomization(root);
  const extensionModules = {};
  for (const [name, { rule, oxlintModule }] of Object.entries(extension.rules)) {
    if (!oxlintModule) continue;
    const filename = path.resolve(root, oxlintModule);
    if ((await import(pathToFileURL(filename).href)).default !== rule) {
      throw new TypeError(`Extension rule "${name}" must use the default export of its oxlintModule.`);
    }
    extensionModules[name] = filename;
  }
  const createOwnerConfig = createConfigSession({ config, extension });
  const registry = mergeRuleRegistries(lintMessageRegistry, extension.registry);
  const run = async (input, signal) => {
    drainRuleObservations();
    try {
      const { applicationId, packageId, typescriptProject, clientRuntime, packageRuntime } = input;
      const owner = { applicationId, packageId, typescriptProject, clientRuntime, packageRuntime };
      const { applications, packages } = config.model;
      const app = applicationId ? applications.find(({ id }) => id === applicationId)
        : !packageId && applications.length === 1 && packages.length === 0 ? applications[0] : null;
      const ruleControls = normalizeRuleControls({ ...config.tooling.rules, ...(app?.rules ?? {}) });
      const { results, execution, errors } = await lintOwnerFiles({
        root, files: input.files, config: createOwnerConfig(owner), registry,
        ruleControls, extensionModules, fix: input.fix === true, eslintOnly: input.eslintOnly === true,
        runtimeExtension: typeof extension.extendConfig === "function",
        timeoutMs: input.timeoutMs, signal,
      });
      return { results, errors, diagnostics: lintDiagnostics(results, { kind: "eslint", root, registry, ruleControls }),
        execution: [...execution, ...drainRuleObservations()] };
    } finally {
      // Keep loaded tooling, but release project programs and watches. Different
      // owners must not accumulate TypeScript programs or reuse stale inputs.
      parser.clearCaches();
      if (clearDirectParserCaches !== parser.clearCaches) clearDirectParserCaches();
      drainRuleObservations();
    }
  };
  // Repository extensions may keep module-level state. Preserve the original
  // process boundary for those jobs, including their transitive imports.
  return { run, reusable: parser.parseForESLint === tseslint.parser.parseForESLint && !fs.existsSync(entryPath) };
}

if (typeof process.send === "function") {
  const controller = new AbortController();
  let runner;
  let running = false;
  const abort = () => {
    controller.abort();
    if (!running) process.exit(0);
  };
  process.on("message", async (input) => {
    running = true;
    try {
      runner ??= await createRunner(input);
      const body = JSON.stringify(await runner.run(input, controller.signal));
      if (Buffer.byteLength(body) > MAX_RESULT_BYTES) throw new Error("Lint results exceeded 32 MiB.");
      if (process.connected) process.send({ body, reusable: runner.reusable });
    } catch (error) {
      if (process.connected && !controller.signal.aborted) process.send({ error: error.stack ?? String(error) });
    } finally {
      running = false;
      if (controller.signal.aborted) process.exit(0);
    }
  });
  process.once("disconnect", abort);
  process.once("SIGTERM", abort);
} else {
  const controller = new AbortController();
  process.once("SIGTERM", () => controller.abort());
  const input = JSON.parse(fs.readFileSync(0, "utf8"));
  const runner = await createRunner(input);
  process.stdout.write(JSON.stringify(await runner.run(input, controller.signal)));
}
