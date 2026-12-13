/*
 * @scenario-id monoatlas-cli-config-proposal
 * @targets package:cli
 * @scenario validates and displays the canonical model without writing the source
 * @flow Invoke the MonoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: validates and displays the canonical model without writing the source
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { authorRepositoryConfiguration } from "@monoatlas/analyzer/architecture";
import { afterEach, describe, expect, it } from "vitest";

import { runMonoAtlas } from "#cli/run-cli.js";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";

type JsonObject = Record<string, unknown>;

const roots: string[] = [];

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asJsonObject(value: unknown, label = "value"): JsonObject {
  if (!isJsonObject(value)) throw new TypeError(`Expected ${label} to be an object`);
  return value;
}

function objectAt(value: unknown, ...keys: string[]): JsonObject {
  const field = keys.reduce<unknown>((current, key) => asJsonObject(current, key)[key], value);
  return asJsonObject(field, keys.join("."));
}

function arrayAt(value: unknown, ...keys: string[]): unknown[] {
  const field = keys.reduce<unknown>((current, key) => asJsonObject(current, key)[key], value);
  if (!Array.isArray(field)) throw new TypeError(`Expected ${keys.join(".")} to be an array`);
  return field;
}

function parseJsonObject(text: string): JsonObject {
  return asJsonObject(JSON.parse(text) as unknown, "JSON document");
}

function repository(config: unknown): { root: string; source: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-config-proposal-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, ".monoatlas"), { recursive: true });
  const source = JSON.stringify(config);
  if (typeof source !== "string") throw new TypeError("Expected repository config to serialize as JSON");
  fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), source);
  return { root, source };
}

function singleApplicationConfig(): JsonObject {
  const config: unknown = repositoryModelConfig({
    apps: [{ id: "client", workspaceId: "client", root: "client", units: ["orders"] }],
    servers: [],
    packages: [],
    unmanaged: [],
  });
  return asJsonObject(config, "repository model config");
}

describe("matlas config --proposal", () => {
  it("validates and displays the canonical model without writing the source", async () => {
    const { root, source } = repository(singleApplicationConfig());
    const output: string[] = [];

    const result = await runMonoAtlas({ root, argv: ["config", "--proposal", "--full"], write: (value) => output.push(value) });
    const json = parseJsonObject(output.join(""));

    expect(result).toMatchObject({ apiVersion: "monoatlas.config-proposal/v1", ok: true, command: "config", errors: [] });
    expect(json).toEqual(result);
    expect(objectAt(result, "proposal")).not.toHaveProperty("configVersion");
    expect(objectAt(result, "proposal").catalogVersion).toBe(1);
    expect(arrayAt(result, "model", "applications")).toHaveLength(1);
    expect(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).toBe(source);
  });

  it("reports invalid versioned declarations as proposal errors without writing", async () => {
    const authored = authorRepositoryConfiguration(repositoryModelConfig({
      apps: [{ id: "client", workspaceId: "client", root: "client", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    }));
    const { root, source } = repository({ ...authored, unknownPolicy: true });
    const result = await runMonoAtlas({ root, argv: ["config", "--proposal"], write: () => {} });
    expect(result).toMatchObject({ ok: false, proposal: null, errors: [
      { code: "CONFIG_PROPOSAL_INVALID", message: expect.stringContaining("unknownPolicy") },
    ] });
    expect(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).toBe(source);
  });

  it("reports unknown declarations without replacing them", async () => {
    const config = singleApplicationConfig();
    config.unknownPolicy = true;
    const { root, source } = repository(config);
    const output: string[] = [];

    const result = await runMonoAtlas({ root, argv: ["config", "--proposal"], write: (value) => output.push(value) });

    expect(result).toMatchObject({ ok: false, proposal: null, errors: [{ code: "CONFIG_PROPOSAL_INVALID", message: expect.stringContaining("unknownPolicy") }] });
    expect(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).toBe(source);
  });

  it("rejects malformed values on declared tooling fields", async () => {
    const config = singleApplicationConfig();
    objectAt(config, "tooling", "tools", "eslint").enabled = "false";
    const { root } = repository(config);
    const output: string[] = [];

    const result = await runMonoAtlas({ root, argv: ["config", "--proposal"], write: (value) => output.push(value) });

    expect(result).toMatchObject({ ok: false, proposal: null, errors: [{ code: "CONFIG_PROPOSAL_INVALID", message: expect.stringContaining("tooling.tools.eslint.enabled") }] });
    expect(parseJsonObject(output.join("")).proposal).toBeNull();
  });

  it("validates cross-field application requirements", async () => {
    const config = singleApplicationConfig();
    objectAt(config, "applications", "client").architecture = null;
    const { root } = repository(config);
    const output: string[] = [];

    const result = await runMonoAtlas({ root, argv: ["config", "--proposal"], write: (value) => output.push(value) });

    expect(result).toMatchObject({
      ok: false,
      proposal: null,
      errors: [{ code: "CONFIG_PROPOSAL_INVALID", message: expect.stringContaining("architecture") }],
    });
    expect(parseJsonObject(output.join("")).proposal).toBeNull();
  });

  it("requires --proposal and recommends init when the source config is absent", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-config-proposal-"));
    roots.push(root);

    const missingFlag: string[] = [];
    const missingFlagResult = await runMonoAtlas({ root, argv: ["config"], write: (value) => missingFlag.push(value) });
    expect(asJsonObject(arrayAt(missingFlagResult, "errors")[0], "error").code).toBe("CONFIG_PROPOSAL_REQUIRED");

    const missingFile: string[] = [];
    const missingFileResult = await runMonoAtlas({ root, argv: ["config", "--proposal"], write: (value) => missingFile.push(value) });
    expect(missingFileResult).toMatchObject({ errors: [{ code: "CONFIG_MISSING", hint: expect.stringContaining("matlas init") }] });
    expect(parseJsonObject(missingFile.join("")).apiVersion).toBe("monoatlas.config-proposal/v1");
  });

  it("rejects the retired version-conversion option", async () => {
    await expect(runMonoAtlas({ argv: ["config", "--proposal", "--to-version", "2"], write() {} }))
      .rejects.toThrow(/Unknown matlas config option/);
  });

  it("surfaces malformed YAML as a read error", async () => {
    const { root } = repository(singleApplicationConfig());
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), "paths: [\n");
    const output: string[] = [];

    const result = await runMonoAtlas({ root, argv: ["config", "--proposal"], write: (value) => output.push(value) });

    expect(result.errors[0]).toMatchObject({ code: "CONFIG_READ_ERROR" });
    expect(parseJsonObject(output.join("")).proposal).toBeNull();
  });

  it("describes canonical validation in command help", async () => {
    const output: string[] = [];
    await runMonoAtlas({ argv: ["help", "config"], write: (value) => output.push(value) });
    expect(output.join("\n")).toContain("Displays the declared and resolved models.");
    expect(output.join("\n")).toContain("--proposal");
    expect(output.join("\n")).not.toContain("--to-version");
  });
});
