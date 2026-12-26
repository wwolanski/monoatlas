import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { clearCaches as clearDirectParserCaches } from "@typescript-eslint/parser";
import tseslint from "typescript-eslint";

import { createConfigSession } from "#src/features/analysis/infrastructure/eslint/create-config.js";
import { drainRuleObservations } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { lintDiagnostics } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.js";
import { lintOwnerFiles, lintOwnerFilesBatch } from "#src/features/analysis/infrastructure/eslint/oxlint-runner.js";
import { sourceSyntaxConfig } from "#src/features/analysis/infrastructure/eslint/source-syntax-config.js";
import type { LintRequest } from "#src/features/analysis/infrastructure/eslint/workspace-client-lint.types.js";
import { loadExtensionAt, workspaceCustomizationEntry } from "#src/features/analysis/infrastructure/extensions/load-extension.js";
import type { RepositoryModel } from "#src/features/architecture/index.js";
import type { SemanticPortTypes } from "#src/features/repository/typescript.js";
import { normalizeRuleControls } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";
import { mergeRuleRegistries } from "#src/features/rules/validation.js";

const MAX_RESULT_BYTES = 32 * 1024 * 1024;
const require = createRequire(import.meta.url);
const parser = createRequire(require.resolve("typescript-eslint"))("@typescript-eslint/parser") as {clearCaches: typeof clearDirectParserCaches; parseForESLint: typeof tseslint.parser.parseForESLint};

interface RunnerInput extends LintRequest {
  root: string;
  config: { model: RepositoryModel; tooling: { rules?: Record<string, unknown> } };
  requests?: LintRequest[];
  semanticPortTypes?: SemanticPortTypes;
  uiPolicyApplications?: {
    ruleId: string;
    target: { owner: string; paths: readonly string[]; excludedPaths?: readonly string[] };
    parameters: unknown;
    controls: { enabled: boolean; severity: string | null; exceptions?: readonly string[] };
  }[];
}
async function createRunner({ root, config, semanticPortTypes, uiPolicyApplications = [] }: RunnerInput) {
  const { extension, entryPath } = await loadExtensionAt(workspaceCustomizationEntry(root));
  const extensionModules: Record<string, string> = {};
  for (const [name, { rule, oxlintModule }] of Object.entries(extension.rules)) {
    if (!oxlintModule) continue;
    const filename = path.resolve(root, oxlintModule);
    const loaded: unknown = await import(pathToFileURL(filename).href);
    if (!loaded || typeof loaded !== "object" || !("default" in loaded) || loaded.default !== rule) {
      throw new TypeError(`Extension rule "${name}" must use the default export of its oxlintModule.`);
    }
    extensionModules[name] = filename;
  }
  const createOwnerConfig = createConfigSession({ config, extension, semanticPortTypes, uiPolicyApplications });
  const registry = mergeRuleRegistries(lintMessageRegistry, extension.registry);
  const reusable = parser.parseForESLint === tseslint.parser.parseForESLint && !fs.existsSync(entryPath);
  const prepare = (input: LintRequest, signal: AbortSignal) => {
    const { applicationId, packageId, typescriptProject, clientRuntime, packageRuntime } = input;
    const owner = { applicationId, packageId, typescriptProject, clientRuntime, packageRuntime };
    const { applications, packages } = config.model;
    const app = applicationId ? applications.find(({ id }) => id === applicationId)
      : !packageId && applications.length === 1 && packages.length === 0 ? applications[0] : null;
    const ruleControls = normalizeRuleControls({ ...config.tooling.rules, ...(app?.rules ?? {}) });
    return { root, sourceLint: input.sourceLint, typescriptProject, files: input.files, config: input.syntaxOnly ? sourceSyntaxConfig() : createOwnerConfig(owner), registry, ruleControls, extensionModules,
      fix: input.fix === true, eslintOnly: input.eslintOnly === true, runtimeExtension: typeof extension.extendConfig === "function",
      timeoutMs: input.timeoutMs, signal };
  };
  const clear = () => {
    // Keep loaded tooling, but release per-owner TypeScript programs and watches.
    parser.clearCaches();
    if (clearDirectParserCaches !== parser.clearCaches) clearDirectParserCaches();
    drainRuleObservations();
  };
  const format = ({ results, execution, errors }: Awaited<ReturnType<typeof lintOwnerFiles>>, { ruleControls }: ReturnType<typeof prepare>) => {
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
    async run(input: LintRequest, signal: AbortSignal) {
      try {
        const request = prepare(input, signal);
        return format(await lintOwnerFiles(request), request);
      } catch (error) {
        clear();
        throw error;
      }
    },
    async runBatch(inputs: LintRequest[], signal: AbortSignal) {
      if (!reusable || inputs.some(({ fix, eslintOnly }) => fix || eslintOnly)) return null;
      try {
        const requests = inputs.map((input) => ({ ...prepare(input, signal), timeoutMs: input.timeoutMs ?? 120_000 }));
        return await lintOwnerFilesBatch(requests, (result: Awaited<ReturnType<typeof lintOwnerFiles>>, index: number) => format(result, requests[index]));
      } catch (error) {
        clear();
        throw error;
      }
    },
  };
}

if (typeof process.send === "function") {
  const controller = new AbortController();
  let runner: Awaited<ReturnType<typeof createRunner>> | undefined;
  let running = false;
  const abort = () => {
    controller.abort();
    if (!running) process.exit(0);
  };
  const receive = async (input: RunnerInput) => {
    running = true;
    try {
      if (input.requests && fs.existsSync(workspaceCustomizationEntry(input.root))) {
        if (process.connected) process.send?.({ body: "null", reusable: false });
        return;
      }
      runner ??= await createRunner(input);
      const output = input.requests ? await runner.runBatch(input.requests, controller.signal) : await runner.run(input, controller.signal);
      const body = JSON.stringify(output);
      if (Buffer.byteLength(body) > MAX_RESULT_BYTES) throw new Error("Lint results exceeded 32 MiB.");
      if (process.connected) process.send?.({ body, reusable: runner.reusable });
    } catch (error) {
      if (process.connected && !controller.signal.aborted) process.send?.({ error: error instanceof Error ? error.stack ?? error.message : String(error) });
    } finally {
      running = false;
      if (controller.signal.aborted) process.exit(0);
    }
  };
  process.on("message", (input: RunnerInput) => { void receive(input); });
  process.once("disconnect", abort);
  process.once("SIGTERM", abort);
} else {
  const controller = new AbortController();
  process.once("SIGTERM", () => controller.abort());
  const input = JSON.parse(fs.readFileSync(0, "utf8")) as RunnerInput;
  const runner = await createRunner(input);
  process.stdout.write(JSON.stringify(await runner.run(input, controller.signal)));
}
