/*
 * @scenario-id monoatlas-analyzer-workspace-required-seed-files
 * @targets package:analyzer
 * @scenario generates exact required files only within selected parents and the checker enforces the same contract
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: generates exact required files only within selected parents and the checker enforces the same contract
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, expect, it, vi } from "vitest";

import type * as Reference from "#src/features/architecture/domain/reference.js";
import { loadConfig } from "#src/features/configuration/composition/operations/node.js";

const roots: string[] = [];

afterEach(() => {
  vi.doUnmock("#src/features/architecture/domain/reference.js");
  vi.resetModules();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

it("generates exact required files only within selected parents and the checker enforces the same contract", async () => {
  vi.resetModules();
  vi.doMock("#src/features/architecture/domain/reference.js", async (importOriginal) => {
    const original = await importOriginal<typeof Reference>();
    return { ...original, createReferenceArchitecture(options: Parameters<typeof original.createReferenceArchitecture>[0]) {
      const reference = original.createReferenceArchitecture(options);
      const app = reference.nodes.find((node) => node.path.endsWith("/app"));
      const domain = reference.nodes.find((node) => node.role === "domain" && node.path.includes("/features/"));
      const requiredFile = (parent: typeof reference.nodes[number]) => ({
        ...parent, path: `${parent.path}/contract.ts`, kind: "file", role: parent.role,
        open: false, allowFiles: false, required: true, presence: "required", requirement: "exact",
        nodeId: `${parent.nodeId}.contract`, owner: parent.owner, contentKind: "base",
        templateId: parent.role === "composition" ? "seed.base.app-main" : "seed.starter.feature-domain", templateVersion: 1,
      });
      return { ...reference, nodes: [...reference.nodes, requiredFile(app!), requiredFile(domain!)] };
    } };
  });
  const { seedWorkspace } = await import("#src/features/seed/composition/seed-workspace.js");
  const { checkReferenceStructure } = await import("#src/features/analysis/composition/operations/reference-structure.js");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-required-seed-"));
  roots.push(root);
  const applications = { client: { kind: "react-client" as const, root: "client" } };
  const options = { applications, featureNames: ["example"] };
  const minimal = seedWorkspace(root, { ...options, dryRun: true });
  expect(minimal.files).not.toContain("client/src/features/example/domain/contract.ts");
  const selected = { ...options, selection: { starters: true } };
  const preview = seedWorkspace(root, { ...selected, dryRun: true });
  expect(preview.entries).toContainEqual(expect.objectContaining({ path: "client/src/app/contract.ts", reason: expect.objectContaining({ code: "required-file" }) }));
  expect(preview.files).toContain("client/src/app/main.ts");
  expect(preview.files).toContain("client/src/features/example/domain/contract.ts");
  expect(fs.readdirSync(root)).toEqual([]);
  seedWorkspace(root, selected);
  expect(fs.readFileSync(path.join(root, "client/src/app/contract.ts"), "utf8")).toContain("Start the application");
  expect(fs.readFileSync(path.join(root, "client/src/app/main.ts"), "utf8")).toContain("createRoot");
  expect(fs.readFileSync(path.join(root, "client/src/features/example/domain/contract.ts"), "utf8")).toContain("Define this feature's values");
  const config = loadConfig(root);
  const application = config.applications.client;
  const architecture = application.architecture;
  if (architecture?.profile !== "feature-layered") throw new Error("Missing client architecture");
  const check = () => checkReferenceStructure({
    root,
    architecture,
    paths: config.tooling.paths as NonNullable<Parameters<typeof checkReferenceStructure>[0]>["paths"],
    testing: application.testing ?? undefined,
    rules: application.rules,
  });
  expect(check()).toEqual([]);
  fs.rmSync(path.join(root, "client/src/app/contract.ts"));
  expect(check()).toContainEqual(expect.objectContaining({
    ruleId: "STRUCTURE-004", location: { file: "client/src/app/contract.ts" }, evidence: expect.objectContaining({ expected: "file" }),
  }));
});
