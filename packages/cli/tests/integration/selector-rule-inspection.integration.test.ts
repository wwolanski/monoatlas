/*
 * @scenario-id monoatlas-cli-selector-rule-inspection
 * @targets package:cli
 * @scenario keeps discovery and static inspection metadata consistent in text and JSON
 * @flow Invoke the MonoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: keeps discovery and static inspection metadata consistent in text and JSON
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { isRecord } from "#cli/presentation/json-view.js";
import { runMonoAtlas } from "#cli/run-cli.js";

import { explicitFixtureConfig } from "../../../../tests/support/explicit-fixture-config.js";

const roots: string[] = [];

function record(value: unknown, ...keys: string[]): Record<string, unknown> {
  for (const key of keys) {
    if (!isRecord(value) || Array.isArray(value)) throw new Error(`Missing object before ${key}`);
    value = value[key];
  }
  if (!isRecord(value) || Array.isArray(value)) throw new Error("Expected an object");
  return value;
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("Expected an array");
  return value;
}

function textField(value: unknown): string {
  if (typeof value !== "string") throw new Error("Expected a text field");
  return value;
}

function inspectedRule(result: unknown) {
  const rule = record(result, "inspection", "rule");
  return {
    id: textField(rule.id),
    summary: textField(rule.summary),
    reason: textField(rule.reason),
    fix: textField(rule.fix),
    subject: textField(rule.subject),
    message: textField(rule.message),
    details: list(rule.details).map(textField),
  };
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("selector pilot CLI rule inspection", () => {
  it("shows related requirements before a repair and prints each reason and fix once", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-related-rules-"));
    roots.push(root);
    const text: string[] = [];
    const result = await runMonoAtlas({ root, argv: ["inspect-rule", "QUALITY-006", "--format=text", "--full"], write: line => text.push(line) });
    const { reason, fix } = inspectedRule(result);
    expect(text[0].split(reason)).toHaveLength(2);
    expect(text[0].split(fix)).toHaveLength(2);
    expect(text[0]).toContain("Related requirements: TYPESCRIPT-005, TYPESCRIPT-007");
    expect(text[0]).toContain("tooling.rules.QUALITY-006");
    const json: string[] = [];
    await runMonoAtlas({ root, argv: ["rules", "--search", "QUALITY-006", "--format=json"], write: line => json.push(line) });
    expect(JSON.parse(json[0])).toMatchObject({ rules: [{ catalog: { relatedRules: ["TYPESCRIPT-005", "TYPESCRIPT-007"] } }] });
  });

  it("keeps discovery and static inspection metadata consistent in text and JSON", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-static-metadata-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, ".monoatlas"));
    // A static description must work independently of repository configuration.
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), "invalid: [");
    const ids = ["HTTP-013", "PURITY-001", "STATE-010", "TYPECHECK-001", "XSTATE-001"];
    const discovered = await Promise.all(ids.map(async (id) => {
      const output: string[] = [];
      await runMonoAtlas({ root, argv: ["rules", "--search", id, "--format=json"], write: (line) => output.push(line) });
      const discovery = record(JSON.parse(output[0]));
      expect(discovery.apiVersion).toBe("monoatlas.rule-discovery/v3");
      expect(discovery.rules).toHaveLength(1);
      const listing = record(list(discovery.rules)[0]);
      return { ...listing, id: textField(listing.id), summary: textField(listing.summary) };
    }));
    expect(list(record(discovered.find(({ id }) => id === "HTTP-013"), "catalog").profiles)).toContain("server");
    expect(list(record(discovered.find(({ id }) => id === "TYPECHECK-001"), "catalog").profiles)).toContain("repository");
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'throw new Error("Temporary repository extension failed");');
    await expect(runMonoAtlas({ root, argv: ["inspect-rule", "--workspace", "PURITY-001"], write() {} }))
      .rejects.toThrow("Temporary repository extension failed");
    for (const listing of discovered) {
      const { id } = listing;
      const qualification = record(listing, "catalog");
      expect(list(qualification.profiles).length).toBeGreaterThan(0);
      expect(list(qualification.targets).length).toBeGreaterThan(0);
      expect(list(qualification.relatedRules)).toBeDefined();
      const result = await runMonoAtlas({ root, argv: ["inspect-rule", id], write() {} });
      const rule = inspectedRule(result);
      expect(listing.id).toBe(rule.id);
      expect(listing.summary).toBe(rule.summary);
      const text: string[] = [];
      await runMonoAtlas({ root, argv: ["inspect-rule", id, "--format=text", "--full"], write: (line) => text.push(line) });
      for (const value of [rule.summary, rule.reason, rule.fix, rule.subject]) {
        expect(text[0]).toContain(value);
      }
      expect(text[0]).toContain("Resolved parameter schema:");
      expect(text[0]).toContain("effective activation requires path inspection");
      expect(rule).toHaveProperty("message", expect.any(String));
      expect(rule).toHaveProperty("details", expect.any(Array));
    }
    const httpInspection = await runMonoAtlas({ root, argv: ["inspect-rule", "HTTP-013"], write() {} });
    const httpText: string[] = [];
    await runMonoAtlas({ root, argv: ["inspect-rule", "HTTP-013", "--format=text", "--full"], write: (line) => httpText.push(line) });
    expect(record(httpInspection, "inspection", "architecture").httpOption).toMatchObject({
      id: "rate-limit", module: "http", scope: "application",
      path: "applications.<id>.architecture.extensions.http.decisions.rate-limit",
    });
    expect(httpText[0]).toContain("HTTP option evidence mode: static");
    expect(httpText[0]).toContain("extensions.http.decisions.rate-limit");
    const xstateOutput: string[] = [];
    const xstateResult = await runMonoAtlas({ root, argv: ["inspect-rule", "XSTATE-001", "--format=text", "--full"], write: (line) => xstateOutput.push(line) });
    const xstateRule = inspectedRule(xstateResult);
    const xstateDetails = xstateRule.details;
    expect(xstateDetails).toHaveLength(1);
    expect(xstateOutput[0]).toContain("Guidance:");
    expect(xstateOutput[0]).toContain(xstateDetails[0]);
    expect(xstateOutput[0]).toContain(`Diagnostic message template:\n${xstateRule.message}`);
    fs.rmSync(path.join(root, ".monoatlas/index.js"));
    const text: string[] = [];
    await runMonoAtlas({ root, argv: ["rules", "--search", "TYPECHECK-001", "--format=text"], write: (line) => text.push(line) });
    const typecheck = discovered.find(({ id }) => id === "TYPECHECK-001");
    if (!typecheck) throw new Error("Missing TYPECHECK-001");
    const typecheckCatalog = record(typecheck, "catalog");
    const labels = { client: "Client", server: "Server", package: "Packages", repository: "Repository" } as const;
    const profiles = list(typecheckCatalog.profiles).map((profile) => labels[String(profile) as keyof typeof labels]).join(", ");
    const target = record(list(typecheckCatalog.targets)[0]);
    expect(text[0].split("\n")).toEqual([
      "Showing rules 1–1 of 1.",
      `TYPECHECK-001 — ${typecheck.summary}`,
      `  Profiles: ${profiles}`,
      `  Recognition: ${String(target.element)} [${String(target.provider)}/${String(target.integration)}:${String(target.rule)}]: ${String(target.recognition)}`,
      "Inspect built-in rules with matlas inspect-rule <ID> and repository rules with matlas inspect-rule --workspace <ID>.",
    ]);
  });

  it("inspects each atomic rule and rejects the retired umbrella without writes or provider execution", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-selector-inspect-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, ".monoatlas"));
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const before = JSON.stringify(explicitFixtureConfig({
      paths: { source: "missing-source", features: null, packages: null, tests: null, tsconfig: "missing-tsconfig.json" },
      tools: { eslint: { enabled: true }, typecheck: { enabled: true, projects: ["missing-tsconfig.json"] }, knip: { enabled: true } },
    }));
    fs.writeFileSync(configPath, before);
    const writeOutput = vi.fn();
    const executorNames = new Set<string>();

    for (const ruleId of ["BOUNDARY-031", "PURITY-001", "PURITY-002"]) {
      const output: string[] = [];
      const result = await runMonoAtlas({ root, argv: ["inspect-rule", ruleId, "--full"], write: (line) => output.push(line), writeOutput });
      expect(result).toMatchObject({ ok: true, command: "inspect-rule" });
      const inspection = record(JSON.parse(output.join("")));
      expect(inspection).toMatchObject({
        apiVersion: "monoatlas.rule-inspection/v4", rule: { id: ruleId, kind: "rule" },
        configuration: { path: `rules.${ruleId}`, defaults: { enabled: true, severity: "error", exceptions: [] } },
      });
      const schema = record(inspection, "configuration", "schema");
      expect(record(list(schema.oneOf)[1]).properties).toEqual(expect.objectContaining({
        enabled: expect.any(Object), severity: expect.any(Object), exceptions: expect.any(Object),
      }));
      for (const executor of list(record(inspection.rule).executors)) executorNames.add(textField(record(executor).rule));
      const text: string[] = [];
      await runMonoAtlas({ root, argv: ["inspect-rule", ruleId, "--format=text", "--full"], write: (line) => text.push(line), writeOutput });
      expect(text.join("\n")).toContain(`Configuration path: rules.${ruleId}`);
    }
    expect(executorNames).toEqual(new Set([
      "local/selector-runtime-dependencies",
      "local/selector-external-effects",
      "local/ui-model-external-effects",
      "local/selector-input-mutation",
      "local/ui-model-input-mutation",
    ]));
    await expect(runMonoAtlas({ root, argv: ["inspect-rule", "ARCH-029"], write() {}, writeOutput }))
      .rejects.toThrow(/Retired.*BOUNDARY-031.*PURITY-001.*PURITY-002/);
    expect(writeOutput).not.toHaveBeenCalled();
    expect(fs.readFileSync(configPath, "utf8")).toBe(before);
    expect(fs.readdirSync(root)).toEqual([".monoatlas"]);
    expect(fs.readdirSync(path.join(root, ".monoatlas"))).toEqual(["config.yaml"]);
  });
});
