import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runRepoAtlas } from "@cli/run-cli.js";
import { loadConfig } from "@repoatlas/analyzer/config";

const roots = [];
function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-seed-cli-"));
  roots.push(root);
  return root;
}
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("architecture commands", () => {
  it("prints a complete preview without creating files and exposes versioned reference JSON", async () => {
    const root = temporaryRoot();
    const output = [];
    await runRepoAtlas({ root, argv: ["seed", "--dry-run", "--format=json"], write: (value) => output.push(value) });
    const preview = JSON.parse(output.join(""));
    expect(preview.files).toContain(".repoatlas/config.yaml");
    expect(fs.readdirSync(root)).toEqual([]);
    output.length = 0;
    await runRepoAtlas({ root, argv: ["reference", "--format", "json", "--extension", "backend-integration=true", "--decision", "api-contracts=dto", "--feature", "orders"], write: (value) => output.push(value) });
    const reference = JSON.parse(output.join(""));
    expect(reference.apiVersion).toBe("repoatlas.reference/v2");
    expect(reference.nodes.map((node) => node.path)).toContain("src/features/orders/infrastructure/api/dto");
    expect(fs.readdirSync(root)).toEqual([]);
  });
  it.each([
    [],
    ["--extension", "backend-integration=true", "--extension", "ui-logic=true", "--decision", "api-contracts=dto", "--decision", "http-client=feature", "--decision", "ui-logic=directory", "--layer", "ui=presentation", "--feature", "orders"],
  ].map((options) => [options]))("generates a foundation that passes every enabled provider: %j", async (options) => {
    const root = temporaryRoot();
    await runRepoAtlas({ root, argv: ["seed", ...options], write() {} });
    const config = loadConfig(root);
    expect(config.architecture.profile).toBe("feature-layered");
    expect(config.tools.eslint.enabled).toBe(true);
    expect(config.tools.typecheck.enabled).toBe(true);
    expect(config.tools.knip.enabled).toBe(true);
    const result = await runRepoAtlas({ root, argv: ["check", "--format", "json"], write() {} });
    expect(result.errors).toEqual([]);
    expect(result.diagnostics).toEqual([]);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    const reference = await runRepoAtlas({ root, argv: ["reference"], write() {} });
    expect(reference.reference.architecture).toEqual(config.architecture);
  }, 30000);
  it.each([["--layer", "unknown=value"], ["--layer", "ui=domain"], ["--feature", "../escape"], ["--api-style", "dto"], ["--ui-style", "split"], ["--http-client", "shared"], ["--architecture-version", "2"], ["--unknown"]].map((args) => [args]))("rejects invalid seed options before writing: %j", async (args) => {
    const root = temporaryRoot();
    await expect(runRepoAtlas({ root, argv: ["seed", ...args], write() {} })).rejects.toThrow();
    expect(fs.readdirSync(root)).toEqual([]);
  });
  it("rejects a new unclassified source directory through the public repo command", async () => {
    const root = temporaryRoot();
    await runRepoAtlas({ root, argv: ["seed"], write() {} });
    fs.mkdirSync(path.join(root, "src/misc"));
    fs.writeFileSync(path.join(root, "src/misc/value.ts"), "export const value = 1;\n");
    const result = await runRepoAtlas({ root, argv: ["repo", "--format=json"], write() {} });
    expect(result.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ ruleId: "STRUCTURE-002", location: { file: "src/misc" } }));
  });
});
