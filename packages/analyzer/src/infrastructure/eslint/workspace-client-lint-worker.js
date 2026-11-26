import fs from "node:fs";
import { createRequire } from "node:module";

import { ESLint } from "eslint";
import { clearCaches as clearDirectParserCaches } from "@typescript-eslint/parser";
import tseslint from "typescript-eslint";

import { createConfigSession } from "#src/infrastructure/eslint/create-config.js";
import { drainRuleObservations } from "#src/infrastructure/eslint/execution-observation.js";
import { lintDiagnostics } from "#src/infrastructure/eslint/lint-diagnostics.js";
import { lintMessageRegistry, mergeRuleRegistries } from "#src/domain/rules/registry/index.js";
import { loadWorkspaceCustomization } from "#src/infrastructure/extensions/load-extension.js";

const MAX_RESULT_BYTES = 32 * 1024 * 1024;
const require = createRequire(import.meta.url);
const parser = createRequire(require.resolve("typescript-eslint"))("@typescript-eslint/parser");

async function createRunner({ root, config }) {
  const { extension, entryPath } = await loadWorkspaceCustomization(root);
  const createOwnerConfig = createConfigSession({ config, extension });
  const registry = mergeRuleRegistries(lintMessageRegistry, extension.registry);
  const run = async (input) => {
    drainRuleObservations();
    try {
      const eslint = new ESLint({ cwd: root, overrideConfig: createOwnerConfig(input),
        overrideConfigFile: true, allowInlineConfig: false, fix: input.fix === true });
      const results = await eslint.lintFiles(input.files);
      if (input.fix === true) await ESLint.outputFixes(results);
      const app = input.applicationId ? config.model.applications.find(({ id }) => id === input.applicationId) : null;
      const ruleControls = { ...config.tooling.rules, ...(app?.rules ?? {}) };
      return { results, diagnostics: lintDiagnostics(results, { kind: "eslint", root, registry, ruleControls }),
        execution: drainRuleObservations() };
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
  let runner;
  process.on("message", async (input) => {
    try {
      runner ??= await createRunner(input);
      const body = JSON.stringify(await runner.run(input));
      if (Buffer.byteLength(body) > MAX_RESULT_BYTES) throw new Error("ESLint results exceeded 32 MiB.");
      process.send({ body, reusable: runner.reusable });
    } catch (error) {
      process.send({ error: error.stack ?? String(error) });
    }
  });
  process.once("disconnect", () => process.exit(0));
} else {
  const input = JSON.parse(fs.readFileSync(0, "utf8"));
  const runner = await createRunner(input);
  process.stdout.write(JSON.stringify(await runner.run(input)));
}
