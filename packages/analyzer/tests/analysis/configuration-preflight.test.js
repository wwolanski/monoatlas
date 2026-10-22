import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { analyzeRepository } from "@repoatlas/analyzer";
import { materializeRepositoryConfig } from "@repoatlas/analyzer/config";

const roots = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("structured configuration preflight", () => {
  it("preserves every resolver issue and returns before checks execute", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-config-preflight-"));
    roots.push(root);
    const config = materializeRepositoryConfig({ architecture: {} });
    delete config.configVersion;
    delete config.alias;
    delete config.ignores;
    fs.mkdirSync(path.join(root, ".repoatlas"), { recursive: true });
    fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), JSON.stringify(config));
    const output = [];

    const result = await analyzeRepository({ root, command: "typecheck", write: (message) => output.push(message) });

    expect(result.errors.map(({ field, code }) => ({ field, code }))).toEqual([
      { field: "configVersion", code: "missing-declaration" },
      { field: "alias", code: "missing-declaration" },
      { field: "ignores", code: "missing-declaration" },
    ]);
    expect(result).toMatchObject({ ok: false, diagnostics: [], execution: { records: [] }, coverage: null, configuration: { status: "invalid" } });
    expect(output).toEqual([]);
  });
});
