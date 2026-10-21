import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "@repoatlas/analyzer/config";
import { afterEach, describe, expect, it } from "vitest";
import { runRepoAtlas } from "@cli/run-cli.js";
import { prepareReactPlatformFixture } from "./helpers/react-platform-fixture.js";

const roots = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("consistent public analysis outcomes", () => {
  it.each(["warning", "info", "error"])("uses the same %s outcome for lint and native diagnostics", async (severity) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-outcome-"));
    roots.push(root);
    await runRepoAtlas({ root, argv: ["seed", "--feature", "orders"], write() {} });
    prepareReactPlatformFixture(root);
    fs.mkdirSync(path.join(root, "client/src/misc"));
    fs.mkdirSync(path.join(root, "client/src/features/orders/domain"), { recursive: true });
    fs.writeFileSync(path.join(root, "client/src/features/orders/domain/private.ts"), "export {};\n");
    fs.appendFileSync(path.join(root, "client/src/app/main.ts"), 'import "@/features/orders/index.js";\nimport "@/features/orders/domain/private.js";\n');
    const knipPath = path.join(root, ".repoatlas/knip.json");
    const knip = JSON.parse(fs.readFileSync(knipPath, "utf8"));
    knip.entry = ["client/src/app/main.ts"];
    fs.writeFileSync(knipPath, JSON.stringify(knip));
    const file = path.join(root, ".repoatlas/config.yaml");
    const config = loadConfig(root);
    delete config.root;
    config.rules = { "ARCH-007": { severity }, "STRUCTURE-002": { severity } };
    fs.writeFileSync(file, JSON.stringify(config));
    const output = [];
    const result = await runRepoAtlas({ root, argv: ["check", "--format=json"], write: (value) => output.push(value) });
    const json = JSON.parse(output.join(""));
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(severity !== "error");
    expect(json.diagnostics).toHaveLength(2);
    expect(json.diagnostics.map(({ ruleId }) => ruleId).sort()).toEqual(["ARCH-007", "STRUCTURE-002"]);
    expect(json.diagnostics.every((diagnostic) => diagnostic.severity === severity && diagnostic.location.file && diagnostic.capability && diagnostic.provider.id)).toBe(true);
    expect(json.summary).toEqual({ problems: 2, errors: severity === "error" ? 2 : 0, warnings: severity === "warning" ? 2 : 0, info: severity === "info" ? 2 : 0 });
  }, 30000);
});
