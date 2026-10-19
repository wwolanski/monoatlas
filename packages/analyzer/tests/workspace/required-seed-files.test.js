import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";

const roots = [];

afterEach(() => {
  vi.doUnmock("#src/architecture/reference.js");
  vi.resetModules();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

it("generates exact required files only within selected parents and the checker enforces the same contract", async () => {
  vi.resetModules();
  vi.doMock("#src/architecture/reference.js", async (importOriginal) => {
    const original = await importOriginal();
    return { ...original, createReferenceArchitecture(options) {
      const reference = original.createReferenceArchitecture(options);
      const app = reference.nodes.find((node) => node.path.endsWith("/app"));
      const domain = reference.nodes.find((node) => node.role === "domain" && node.path.includes("/features/"));
      const requiredFile = (parent) => ({
        ...parent, path: `${parent.path}/contract.ts`, kind: "file", role: parent.role,
        open: false, allowFiles: false, required: true, presence: "required", requirement: "exact",
      });
      return { ...reference, nodes: [...reference.nodes, requiredFile(app), requiredFile(domain)] };
    } };
  });
  const { seedWorkspace } = await import("@/workspace/seed-workspace.js");
  const { checkReferenceStructure } = await import("@/providers/reference-structure.js");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-required-seed-"));
  roots.push(root);
  const preview = seedWorkspace(root, { dryRun: true });
  expect(preview.entries).toContainEqual(expect.objectContaining({ path: "src/app/contract.ts", reason: expect.objectContaining({ code: "required-file" }) }));
  expect(preview.files).not.toContain("src/features/example/domain/contract.ts");
  expect(fs.readdirSync(root)).toEqual([]);
  seedWorkspace(root);
  expect(fs.readFileSync(path.join(root, "src/app/contract.ts"), "utf8")).toBe("");
  const config = { root, architecture: {}, paths: { source: "src", features: "src/features", packages: null, tests: null } };
  expect(checkReferenceStructure(config)).toEqual([]);
  fs.rmSync(path.join(root, "src/app/contract.ts"));
  expect(checkReferenceStructure(config)).toContainEqual(expect.objectContaining({
    ruleId: "STRUCTURE-002", location: { file: "src/app/contract.ts" }, evidence: expect.objectContaining({ expected: "file" }),
  }));
});
