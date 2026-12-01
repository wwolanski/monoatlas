/*
 * @scenario-id repoatlas-cli-config-proposal
 * @targets package:cli
 * @scenario validates and displays the canonical model without writing the source
 * @flow Invoke the RepoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: validates and displays the canonical model without writing the source
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runRepoAtlas } from "#cli/run-cli.js";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function repository(config) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-config-proposal-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, ".repoatlas"), { recursive: true });
  const source = JSON.stringify(config);
  fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), source);
  return { root, source };
}

function singleApplicationConfig() {
  return repositoryModelConfig({
    apps: [{ id: "client", workspaceId: "client", root: "client", units: ["orders"] }],
    servers: [],
    packages: [],
    unmanaged: [],
  });
}

describe("repoatlas config --proposal", () => {
  it("validates and displays the canonical model without writing the source", async () => {
    const { root, source } = repository(singleApplicationConfig());
    const output = [];

    const result = await runRepoAtlas({ root, argv: ["config", "--proposal", "--full"], write: (value) => output.push(value) });
    const json = JSON.parse(output.join(""));

    expect(result).toMatchObject({ apiVersion: "repoatlas.config-proposal/v1", ok: true, command: "config", errors: [] });
    expect(json).toEqual(result);
    expect(result.proposal).not.toHaveProperty("configVersion");
    expect(result.proposal.catalogVersion).toBe(1);
    expect(result.model.applications).toHaveLength(1);
    expect(fs.readFileSync(path.join(root, ".repoatlas/config.yaml"), "utf8")).toBe(source);
  });

  it("reports unknown declarations without replacing them", async () => {
    const config = singleApplicationConfig();
    config.unknownPolicy = true;
    const { root, source } = repository(config);
    const output = [];

    const result = await runRepoAtlas({ root, argv: ["config", "--proposal"], write: (value) => output.push(value) });

    expect(result).toMatchObject({ ok: false, proposal: null, errors: [{ code: "CONFIG_PROPOSAL_INVALID", message: expect.stringContaining("unknownPolicy") }] });
    expect(fs.readFileSync(path.join(root, ".repoatlas/config.yaml"), "utf8")).toBe(source);
  });

  it("rejects malformed values on declared tooling fields", async () => {
    const config = singleApplicationConfig();
    config.tooling.tools.eslint.enabled = "false";
    const { root } = repository(config);
    const output = [];

    const result = await runRepoAtlas({ root, argv: ["config", "--proposal"], write: (value) => output.push(value) });

    expect(result).toMatchObject({ ok: false, proposal: null, errors: [{ code: "CONFIG_PROPOSAL_INVALID", message: expect.stringContaining("tooling.tools.eslint.enabled") }] });
    expect(JSON.parse(output.join("")).proposal).toBeNull();
  });

  it("validates cross-field application requirements", async () => {
    const config = singleApplicationConfig();
    config.applications.client.architecture = null;
    const { root } = repository(config);
    const output = [];

    const result = await runRepoAtlas({ root, argv: ["config", "--proposal"], write: (value) => output.push(value) });

    expect(result).toMatchObject({
      ok: false,
      proposal: null,
      errors: [{ code: "CONFIG_PROPOSAL_INVALID", message: expect.stringContaining("architecture") }],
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

  it("rejects the retired version-conversion option", async () => {
    await expect(runRepoAtlas({ argv: ["config", "--proposal", "--to-version", "2"], write() {} }))
      .rejects.toThrow(/Unknown repoatlas config option/);
  });

  it("surfaces malformed YAML as a read error", async () => {
    const { root } = repository(singleApplicationConfig());
    fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), "paths: [\n");
    const output = [];

    const result = await runRepoAtlas({ root, argv: ["config", "--proposal"], write: (value) => output.push(value) });

    expect(result.errors[0]).toMatchObject({ code: "CONFIG_READ_ERROR" });
    expect(JSON.parse(output.join("")).proposal).toBeNull();
  });

  it("describes canonical validation in command help", async () => {
    const output = [];
    await runRepoAtlas({ argv: ["help", "config"], write: (value) => output.push(value) });
    expect(output.join("\n")).toContain("Displays the declared and resolved models.");
    expect(output.join("\n")).toContain("--proposal");
    expect(output.join("\n")).not.toContain("--to-version");
  });
});
