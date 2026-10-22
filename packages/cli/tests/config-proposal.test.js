import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runRepoAtlas } from "@cli/run-cli.js";

const roots = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function repository(configText) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-config-proposal-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, ".repoatlas"), { recursive: true });
  fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), configText);
  return root;
}

describe("repoatlas config --proposal", () => {
  it("materializes missing declarations and discovered feature entries without writing the source", async () => {
    const original = JSON.stringify({
      paths: { source: "src", features: "src/features", packages: null, tests: null, tsconfig: null },
      architecture: {},
    });
    const root = repository(original);
    fs.mkdirSync(path.join(root, "src/features/orders"), { recursive: true });
    fs.mkdirSync(path.join(root, "src/features/billing"), { recursive: true });
    const output = [];

    const result = await runRepoAtlas({ root, argv: ["config", "--proposal"], write: (value) => output.push(value) });
    const json = JSON.parse(output.join(""));

    expect(result).toMatchObject({ apiVersion: "repoatlas.config-proposal/v1", ok: true, command: "config", errors: [] });
    expect(json).toEqual(result);
    expect(result.proposal.configVersion).toBe(1);
    expect(result.proposal.architecture.features).toHaveProperty("orders");
    expect(result.proposal.architecture.features).toHaveProperty("billing");
    expect(result.introducedDeclarations).toContain("configVersion");
    expect(result.introducedDeclarations).toContain("applications");
    expect(result.introducedDeclarations).toContain("architecture.features.billing.decisions.api-operations");
    expect(result.originalContractIssues).toContainEqual(expect.objectContaining({ field: "configVersion", code: "missing-declaration" }));
    expect(result.originalContractIssues).toContainEqual(expect.objectContaining({ field: "architecture.features.orders", code: "required" }));
    expect(fs.readFileSync(path.join(root, ".repoatlas/config.yaml"), "utf8")).toBe(original);
  });

  it("returns an error for malformed declarations instead of replacing them with defaults", async () => {
    const root = repository(JSON.stringify({ unknownPolicy: true }));
    const output = [];

    const result = await runRepoAtlas({ root, argv: ["config", "--proposal"], write: (value) => output.push(value) });

    expect(result).toMatchObject({ ok: false, proposal: null, errors: [{ code: "unknown-declaration" }] });
    expect(result.originalContractIssues).toContainEqual(expect.objectContaining({ field: "unknownPolicy", code: "unknown-declaration" }));
    expect(JSON.parse(output.join("")).proposal).toBeNull();
  });

  it("rejects a malformed value on a known declaration", async () => {
    const root = repository(JSON.stringify({ tools: { eslint: { enabled: "false" } } }));
    const output = [];

    const result = await runRepoAtlas({ root, argv: ["config", "--proposal"], write: (value) => output.push(value) });

    expect(result).toMatchObject({ ok: false, proposal: null, errors: [{ code: "CONFIG_PROPOSAL_INVALID", message: expect.stringContaining("tools.eslint.enabled must be a boolean") }] });
    expect(JSON.parse(output.join("")).proposal).toBeNull();
  });

  it("validates the completed proposal against cross-field repository constraints", async () => {
    const root = repository(JSON.stringify({
      paths: { source: "src", features: null, packages: null, tests: null, tsconfig: null },
      architecture: {},
    }));
    const output = [];

    const result = await runRepoAtlas({ root, argv: ["config", "--proposal"], write: (value) => output.push(value) });

    expect(result).toMatchObject({
      ok: false,
      proposal: null,
      errors: [{ code: "CONFIG_PROPOSAL_INVALID", message: expect.stringContaining("feature-layered requires paths.features") }],
    });
    expect(JSON.parse(output.join("")).proposal).toBeNull();
  });

  it("requires --proposal and recommends init when the source config is absent", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-config-proposal-"));
    roots.push(root);

    const missingFlag = [];
    const missingFlagResult = await runRepoAtlas({ root, argv: ["config"], write: (value) => missingFlag.push(value) });
    expect(missingFlagResult.errors[0].code).toBe("CONFIG_PROPOSAL_REQUIRED");

    const missingFile = [];
    const missingFileResult = await runRepoAtlas({ root, argv: ["config", "--proposal"], write: (value) => missingFile.push(value) });
    expect(missingFileResult.errors[0]).toMatchObject({ code: "CONFIG_MISSING", hint: expect.stringContaining("repoatlas init") });
    expect(JSON.parse(missingFile.join("")).apiVersion).toBe("repoatlas.config-proposal/v1");
  });

  it("surfaces malformed YAML as a read error", async () => {
    const root = repository("paths: [\n");
    const output = [];

    const result = await runRepoAtlas({ root, argv: ["config", "--proposal"], write: (value) => output.push(value) });

    expect(result.errors[0]).toMatchObject({ code: "CONFIG_READ_ERROR" });
    expect(JSON.parse(output.join("")).proposal).toBeNull();
  });

  it("explains that defaults require review in command help", async () => {
    const output = [];
    await runRepoAtlas({ argv: ["help", "config"], write: (value) => output.push(value) });
    expect(output.join("\n")).toContain("review every choice before saving or using the document");
    expect(output.join("\n")).toContain("--proposal");
  });
});
