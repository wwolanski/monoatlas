import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { clearCaches as clearDirectParserCaches } from "@typescript-eslint/parser";
import tseslint from "typescript-eslint";

import { createConfigSession } from "#src/features/analysis/infrastructure/adapters/out/eslint/create-config.js";
import { drainRuleObservations } from "#src/features/analysis/infrastructure/adapters/out/eslint/execution-observation.js";
import { lintDiagnostics } from "#src/features/analysis/infrastructure/adapters/out/eslint/lint-diagnostics.js";
import { lintOwnerFiles, lintOwnerFilesBatch } from "#src/features/analysis/infrastructure/adapters/out/eslint/oxlint-runner.js";
import { loadWorkspaceCustomization, workspaceCustomizationEntry } from "#src/features/analysis/infrastructure/adapters/out/extensions/load-extension.js";
import { mergeRuleRegistries } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { normalizeRuleControls } from "#src/features/rules/domain/rule-controls.js";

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
  const reusable = parser.parseForESLint === tseslint.parser.parseForESLint && !fs.existsSync(entryPath);
  const prepare = (input, signal) => {
    const { applicationId, packageId, typescriptProject, clientRuntime, packageRuntime } = input;
    const owner = { applicationId, packageId, typescriptProject, clientRuntime, packageRuntime };
    const { applications, packages } = config.model;
    const app = applicationId ? applications.find(({ id }) => id === applicationId)
      : !packageId && applications.length === 1 && packages.length === 0 ? applications[0] : null;
    const ruleControls = normalizeRuleControls({ ...config.tooling.rules, ...(app?.rules ?? {}) });
    return { root, files: input.files, config: createOwnerConfig(owner), registry, ruleControls, extensionModules,
      fix: input.fix === true, eslintOnly: input.eslintOnly === true, runtimeExtension: typeof extension.extendConfig === "function",
      timeoutMs: input.timeoutMs, signal };
  };
  const clear = () => {
    // Keep loaded tooling, but release per-owner TypeScript programs and watches.
    parser.clearCaches();
    if (clearDirectParserCaches !== parser.clearCaches) clearDirectParserCaches();
    drainRuleObservations();
  };
  const format = ({ results, execution, errors }, { ruleControls }) => {
    try {
      return { results, errors, diagnostics: lintDiagnostics(results, { kind: "eslint", root, registry, ruleControls }),
        execution: [...execution, ...drainRuleObservations()] };
    } finally {
      clear();
    }
  };
  // Repository extensions may keep module-level state. Preserve the original
  // process boundary for those jobs, including their transitive imports.
  return {
    reusable,
    async run(input, signal) {
      try {
        const request = prepare(input, signal);
        return format(await lintOwnerFiles(request), request);
      } catch (error) {
        clear();
        throw error;
      }
    },
    async runBatch(inputs, signal) {
      if (!reusable || inputs.some(({ fix, eslintOnly }) => fix || eslintOnly)) return null;
      try {
        const requests = inputs.map((input) => prepare(input, signal));
        return await lintOwnerFilesBatch(requests, (result, index) => format(result, requests[index]));
      } catch (error) {
        clear();
        throw error;
      }
    },
  };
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
      if (input.requests && fs.existsSync(workspaceCustomizationEntry(input.root))) {
        if (process.connected) process.send({ body: "null", reusable: false });
        return;
      }
      runner ??= await createRunner(input);
      const output = input.requests ? await runner.runBatch(input.requests, controller.signal) : await runner.run(input, controller.signal);
      const body = JSON.stringify(output);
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
