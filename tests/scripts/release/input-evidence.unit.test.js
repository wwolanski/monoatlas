import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { readinessHistoryDirectory, readinessRegistryPath, readinessRequirementsDirectory } from "../../../scripts/release/baseline-paths.mjs";
import { inputEvidence } from "../../../scripts/release/input-evidence.mjs";

const roots = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function command(root, args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (result.error || result.status !== 0) throw new Error(result.error?.message ?? result.stderr);
  return result.stdout.trim();
}

function write(root, relative, contents) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
}

function repository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-input-evidence-"));
  roots.push(root);
  command(root, ["init", "--quiet", "--object-format=sha1"]);
  write(root, ".gitignore", "/build/\n/node_modules/\n");
  write(root, "package.json", '{"name":"input-evidence-fixture"}\n');
  write(root, "packages/analyzer/src/index.js", "export const value = 1;\n");
  command(root, ["add", "."]);
  command(root, ["-c", "user.name=Input Evidence Test", "-c", "user.email=input-evidence@example.invalid", "commit", "--quiet", "-m", "initial"]);
  return root;
}

describe("release input evidence", () => {
  it("produces a deterministic fingerprint and records a full SHA-1 commit", () => {
    const root = repository();
    const first = inputEvidence(root);
    const second = inputEvidence(root);

    expect(first.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(first.inputFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(second).toEqual(first);
  });

  it("changes the fingerprint for dirty tracked, untracked source, and deleted tracked files", () => {
    const root = repository();
    let fingerprint = inputEvidence(root).inputFingerprint;

    write(root, "packages/analyzer/src/index.js", "export const value = 2;\n");
    const dirtyTracked = inputEvidence(root).inputFingerprint;
    expect(dirtyTracked).not.toBe(fingerprint);
    fingerprint = dirtyTracked;

    write(root, "packages/analyzer/src/new-module.js", "export const added = true;\n");
    const untrackedSource = inputEvidence(root).inputFingerprint;
    expect(untrackedSource).not.toBe(fingerprint);
    fingerprint = untrackedSource;

    write(root, ".oxlintrc.json", '{ "rules": {} }\n');
    const oxlintConfig = inputEvidence(root);
    expect(oxlintConfig.files).toContainEqual(expect.objectContaining({ path: ".oxlintrc.json" }));
    expect(oxlintConfig.inputFingerprint).not.toBe(fingerprint);
    fingerprint = oxlintConfig.inputFingerprint;

    fs.rmSync(path.join(root, "packages/analyzer/src/index.js"));
    expect(inputEvidence(root).inputFingerprint).not.toBe(fingerprint);
  });

  it("ignores build output, node_modules, and the R11 readiness registry", () => {
    const root = repository();
    const fingerprint = inputEvidence(root).inputFingerprint;

    write(root, "build/generated.js", "this is output\n");
    write(root, "node_modules/example/index.js", "this is installed\n");
    write(root, readinessRegistryPath, '{"status":"pending"}\n');

    expect(inputEvidence(root).inputFingerprint).toBe(fingerprint);
  });

  it("includes owner documentation but excludes archived Markdown and JSON reports", () => {
    const root = repository();
    write(root, "docs/usage.md", "Current usage contract.\n");
    command(root, ["add", "docs/usage.md"]);
    command(root, ["-c", "user.name=Input Evidence Test", "-c", "user.email=input-evidence@example.invalid", "commit", "--quiet", "-m", "add owner documentation"]);
    const before = inputEvidence(root).inputFingerprint;

    write(root, "docs/usage.md", "Updated current usage contract.\n");
    const ownerDocumentation = inputEvidence(root).inputFingerprint;
    expect(ownerDocumentation).not.toBe(before);

    write(root, "docs/archive/vision/implementation/monorepo-r11.md", "Historical R11 report.\n");
    write(root, "docs/archive/vision/implementation/monorepo-r11.json", '{"historical":true}\n');
    write(root, `${readinessHistoryDirectory}/report.json`, '{"historical":true}\n');
    expect(inputEvidence(root).inputFingerprint).toBe(ownerDocumentation);

    write(root, `${readinessRequirementsDirectory}/requirements.md`, "Scenario requirements.\n");
    expect(inputEvidence(root).inputFingerprint).not.toBe(ownerDocumentation);
  });

  it("does not change the input fingerprint when only the commit changes", () => {
    const root = repository();
    const before = inputEvidence(root);
    command(root, ["-c", "user.name=Input Evidence Test", "-c", "user.email=input-evidence@example.invalid", "commit", "--allow-empty", "--quiet", "-m", "metadata-only commit"]);
    const after = inputEvidence(root);

    expect(after.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(after.commit).not.toBe(before.commit);
    expect(after.inputFingerprint).toBe(before.inputFingerprint);
  });

  it("includes typed tooling and normalizes MTS line endings", () => {
    const root = repository();
    const before = inputEvidence(root).inputFingerprint;
    write(root, "vitest.config.ts", "export default {};\n");
    expect(inputEvidence(root).inputFingerprint).not.toBe(before);
    write(root, "packages/analyzer/src/worker.mts", "export const version = 1;\n");
    const lf = inputEvidence(root).inputFingerprint;
    write(root, "packages/analyzer/src/worker.mts", "export const version = 1;\r\n");
    expect(inputEvidence(root).inputFingerprint).toBe(lf);
  });

  it("normalizes CRLF and LF for text source inputs", () => {
    const root = repository();
    const lfFingerprint = inputEvidence(root).inputFingerprint;
    write(root, "packages/analyzer/src/index.js", "export const value = 1;\r\n");

    expect(inputEvidence(root).inputFingerprint).toBe(lfFingerprint);
  });
});
