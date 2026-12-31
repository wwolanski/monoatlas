/*
 * @scenario-id monoatlas-protected-save-transition
 * @targets package:analyzer
 * @scenario Move a dependent save and grant from public composition to application.
 * @flow Analyze the public composition bypass → inject an application port → execute conflict and partial-success cases.
 * @expect Architectural diagnostics disappear and the saved and granted outcomes remain distinct.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { expect, it } from "vitest";

import { analyzeRepository } from "@monoatlas/analyzer";
import { readRepositoryConfig } from "@monoatlas/analyzer/config";
import { seedWorkspace } from "@monoatlas/analyzer/workspace";

import { linkConsumerTypeScript } from "../../../../../scripts/acceptance/fixtures/typescript.mjs";

it("keeps protected save coordination in application and preserves both failure outcomes", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-protected-save-"));
  const base = "client/src/features/orders";
  const composition = `${base}/composition/protected-save.ts`;
  const storage = `${base}/infrastructure/storage.ts`;
  const write = (target: string, value: string) => {
    fs.mkdirSync(path.dirname(path.join(root, target)), { recursive: true });
    fs.writeFileSync(path.join(root, target), value);
  };
  try {
    seedWorkspace(root, { featureNames: ["orders"], applications: { client: { kind: "react-client", root: "client" } },
      architecture: { extensions: { "ports-and-adapters": true }, decisions: { "ports-and-adapters-layout": "directional" } } });
    linkConsumerTypeScript(root);
    const authored = readRepositoryConfig(root).authored as { tooling: { rules: Record<string, unknown>; tools: Record<string, { enabled: boolean }> } };
    const tooling = structuredClone(authored.tooling);
    for (const tool of ["eslint", "typecheck", "knip"]) tooling.tools[tool].enabled = false;
    tooling.rules["BOUNDARY-066"] = { enabled: true, severity: "error", exceptions: [], options: { entries: [{
      file: composition, role: "composition", businessStorage: [{ file: storage, type: "BusinessStorage", methods: ["save"] }],
    }] } };
    write(".monoatlas/config/tooling.yaml", JSON.stringify(tooling));
    write("package.json", '{"name":"protected-save-fixture","private":true,"type":"module","workspaces":["client"]}\n');
    write("client/package.json", '{"name":"protected-save-client","private":true,"type":"module"}\n');
    for (const generated of ["client/src/app/main.ts", "client/tests/setup.ts", "client/vite.config.js", "client/vitest.config.js"]) write(generated, "export {};\n");
    write(storage, `export interface BusinessStorage { save(version: number): Promise<{ confirmed: boolean; revision: number }> }
export const storage: BusinessStorage = { async save(version) { return { confirmed: true, revision: version + 1 }; } };
export async function grantAccess(revision: number): Promise<void> { void revision; }
`);
    write(composition, `import { storage, grantAccess } from "../infrastructure/storage.js";
export async function saveAndGrant(version: number) {
  const saved = await storage.save(version);
  if (!saved.confirmed) return { saved: false, granted: false };
  await grantAccess(saved.revision);
  return { saved: true, granted: true };
}
`);
    write(`${base}/index.ts`, 'export { saveAndGrant } from "./composition/protected-save.js";\n');
    const before = await analyzeRepository({ root, command: "check", cacheDirectory: null });
    expect(before.errors).toEqual([]);
    expect(before.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "API-025", location: expect.objectContaining({ file: `${base}/index.ts` }) }),
      expect.objectContaining({ ruleId: "BOUNDARY-066", location: expect.objectContaining({ file: composition }) }),
    ]));

    write(`${base}/application/ports/out/save-port.ts`, `export interface SavePort {
  save(version: number): Promise<{ confirmed: boolean; revision: number }>;
  grant(revision: number): Promise<void>;
}
`);
    write(`${base}/application/save-and-grant.ts`, `import type { SavePort } from "./ports/out/save-port.js";
export function createSaveAndGrant(port: SavePort) {
  return async function saveAndGrant(version: number) {
    const saved = await port.save(version);
    if (!saved.confirmed) return { saved: false, granted: false, reason: "version-conflict" as const };
    try { await port.grant(saved.revision); return { saved: true, granted: true }; }
    catch { return { saved: true, granted: false, reason: "grant-failed" as const }; }
  };
}
`);
    write(`${base}/infrastructure/adapters/out/save-adapter.ts`, `import type { SavePort } from "../../../application/ports/out/save-port.js";
import { storage, grantAccess } from "../../storage.js";
export const saveAdapter: SavePort = { save: storage.save, grant: grantAccess };
`);
    write(composition, `import { createSaveAndGrant } from "../application/save-and-grant.js";
import { saveAdapter } from "../infrastructure/adapters/out/save-adapter.js";
export const saveAndGrant = createSaveAndGrant(saveAdapter);
`);
    const after = await analyzeRepository({ root, command: "check", cacheDirectory: null });
    expect(after.errors).toEqual([]);
    for (const ruleId of ["API-001", "API-025", "API-027", "API-028", "BOUNDARY-066", "BOUNDARY-077"]) {
      expect(after.diagnostics.filter((entry) => entry.ruleId === ruleId)).toEqual([]);
    }
    for (const ruleId of ["API-025", "API-027", "API-028", "BOUNDARY-066", "BOUNDARY-077"]) {
      expect(after.execution.records).toContainEqual(expect.objectContaining({ ruleId, status: "completed", scope: expect.objectContaining({ coverage: "observed" }) }));
    }
    const source = pathToFileURL(path.join(root, `${base}/application/save-and-grant.ts`)).href;
    const runtime = execFileSync(process.execPath, ["--input-type=module", "-e", `
      import assert from "node:assert/strict";
      import { createSaveAndGrant } from ${JSON.stringify(source)};
      let grants = 0;
      const conflict = createSaveAndGrant({ save: async () => ({ confirmed: false, revision: 3 }), grant: async () => { grants++; } });
      assert.deepEqual(await conflict(3), { saved: false, granted: false, reason: "version-conflict" });
      assert.equal(grants, 0);
      const failedGrant = createSaveAndGrant({ save: async () => ({ confirmed: true, revision: 4 }), grant: async (revision) => { assert.equal(revision, 4); grants++; throw new Error("offline"); } });
      assert.deepEqual(await failedGrant(3), { saved: true, granted: false, reason: "grant-failed" });
      assert.equal(grants, 1);
    `], { cwd: root, encoding: "utf8" });
    expect(runtime).toBe("");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
