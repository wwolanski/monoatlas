/*
 * @scenario-id monoatlas-cli-lint-heap-failure
 * @targets package:cli
 * @scenario Report a failed ESLint child in both fix and read stages.
 * @flow Run lint against an isolated workspace with a plugin simulating a V8 heap failure.
 * @expect Text and JSON identify the owner, incomplete coverage and memory limit. The process exits with code 1.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { expect, it } from "vitest";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";

it("reports incomplete coverage for the failing owner and exits unsuccessfully", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-lint-heap-"));
  try {
    const config = repositoryModelConfig({
      apps: [{ id: "renderer", workspaceId: "renderer", root: "client", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    });
    const tooling = config.tooling as { typescript: { projects: string[]; lintProject: string | null }; tools: { typecheck: { projects: string[] } } };
    tooling.typescript.projects = [];
    tooling.typescript.lintProject = null;
    tooling.tools.typecheck.projects = [];
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.mkdirSync(path.join(root, "client/src/features/orders/domain"), { recursive: true });
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "heap-case", private: true, type: "module", workspaces: ["client"] }));
    fs.writeFileSync(path.join(root, "client/package.json"), JSON.stringify({ name: "@probe/renderer", type: "module", private: true }));
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
    fs.writeFileSync(path.join(root, "client/src/features/orders/domain/probe.js"), "export const id = 1;\n");
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), `import fs from "node:fs";
      export default { name: "heap-probe", extendConfig({ config }) {
        const crash = { meta: { schema: [] }, create() { return { Program() {
          fs.writeSync(2, "FATAL ERROR: JavaScript heap out of memory\\n");
          process.exit(23);
        } }; } };
        return [...config, { files: ["**/*.js"], plugins: { probe: { rules: { crash } } }, rules: { "probe/crash": "error" } }];
      } };`);
    const run = (format: string) => {
      const result = spawnSync(process.execPath, [path.resolve("packages/cli/bin/matlas.js"), "lint", "--owner", "application:renderer",
        "--eslint-only", "--fix", "--workers", "1", "--worker-memory", "768", "--format", format, "--full"],
      { cwd: root, encoding: "utf8", timeout: 120_000, maxBuffer: 8 * 1024 * 1024 });
      expect(result.status, result.stderr).toBe(1);
      return result.stdout;
    };
    const report: unknown = JSON.parse(run("json"));
    const text = run("text");
    for (const stage of ["eslint", "eslint-fix"]) {
      const message = `${stage} for application:renderer: ESLint worker ran out of JavaScript heap (configured old-space limit: 768 MiB). Coverage is incomplete.`;
      expect(text).toContain(message);
      expect(report).toMatchObject({ ok: false, status: "error", summary: { errors: 0 },
        errors: expect.arrayContaining([expect.objectContaining({ stage, message: expect.stringContaining(message) })]),
        execution: { records: expect.arrayContaining([expect.objectContaining({ status: "failed",
          scope: expect.objectContaining({ coverage: "unknown" }) })]) } });
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
