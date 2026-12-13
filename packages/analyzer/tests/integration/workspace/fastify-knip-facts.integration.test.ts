/*
 * @scenario-id monoatlas-analyzer-workspace-fastify-knip-facts
 * @targets package:analyzer
 * @scenario uses only the owning workspace entries when Knip declares workspaces
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: uses only the owning workspace entries when Knip declares workspaces
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { collectFastifyKnipEntries } from "../../../src/features/repository/infrastructure/observation/fastify-knip-facts.js";

const roots = new Set<string>();

function fixture({ config = "knip.json", enabled = true, document = null }: { config?: string; enabled?: boolean; document?: string | object | null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-fastify-knip-"));
  roots.add(root);
  if (document !== null) {
    fs.writeFileSync(path.join(root, config), typeof document === "string" ? document : JSON.stringify(document));
  }
  const application = { id: "api", root: "services/api", paths: { source: "services/api/src" },
    architecture: { fastify: { registration: "autoload" } } };
  const tooling = { tools: { knip: { enabled, config } } };
  return { root, application, tooling,
    collect: () => collectFastifyKnipEntries({ root, application, tooling }) };
}

afterEach(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  roots.clear();
});

describe("Fastify Knip entry facts", () => {
  it("uses only the owning workspace entries when Knip declares workspaces", () => {
    const state = fixture({ document: { workspaces: {
      "services/api": { entry: ["src/modules/orders/routes.ts"] },
      "services/other": { entry: ["src/modules/other/routes.ts"] },
    } } });
    expect(state.collect()).toEqual({ entries: ["src/modules/orders/routes.ts"], unknown: [], errors: [] });
  });

  it("strips the application root from repository global entries", () => {
    const state = fixture({ document: { entry: [
      "services/api/src/modules/orders/routes.ts",
      "services/other/src/modules/orders/routes.ts",
    ] } });
    expect(state.collect()).toEqual({ entries: ["src/modules/orders/routes.ts"], unknown: [], errors: [] });
  });

  it("does not evaluate executable Knip configurations", () => {
    const state = fixture({ config: "knip.config.js", document: "export default { entry: ['routes.ts'] };" });
    expect(state.collect()).toMatchObject({ entries: undefined, errors: [], unknown: [
      expect.objectContaining({ ruleIds: ["TOOLING-010"], reason: expect.stringContaining("Executable Knip") }),
    ] });
  });

  it("attributes malformed and missing JSON inputs as TOOLING-010 errors", () => {
    const malformed = fixture({ document: "{\"entry\":" });
    expect(malformed.collect()).toMatchObject({ entries: undefined, unknown: [], errors: [
      expect.objectContaining({ stage: "fastify", field: "knip.json", ruleIds: ["TOOLING-010"], message: expect.stringContaining("Could not read Knip JSON") }),
    ] });

    const missing = fixture({ config: "missing-knip.json" });
    expect(missing.collect()).toMatchObject({ entries: undefined, unknown: [], errors: [
      expect.objectContaining({ field: "missing-knip.json", ruleIds: ["TOOLING-010"] }),
    ] });
  });

  it("keeps disabled Knip input and negative entries unknown", () => {
    const disabled = fixture({ enabled: false, document: { entry: ["services/api/src/routes.ts"] } });
    expect(disabled.collect()).toMatchObject({ entries: undefined, errors: [], unknown: [
      expect.objectContaining({ path: "services/api/src", ruleIds: ["TOOLING-010"] }),
    ] });

    const negative = fixture({ document: { workspaces: { "services/api": {
      entry: ["src/routes.ts", "!src/legacy.ts"],
    } } } });
    expect(negative.collect()).toMatchObject({ entries: undefined, errors: [], unknown: [
      expect.objectContaining({ path: "services/api/src", ruleIds: ["TOOLING-010"] }),
    ] });
  });
});
