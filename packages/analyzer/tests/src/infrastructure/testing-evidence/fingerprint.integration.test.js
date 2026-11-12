/**
 * @scenario-id analyzer-testing-input-fingerprints
 * @targets package:analyzer#responsibility:src/infrastructure/testing-evidence
 * @scenario Testing evidence fingerprints cover runtime implementation and all declared execution inputs.
 * @flow Analyzer runtime sources and owner inputs → command and prerequisite paths → stable evidence fingerprint.
 * @expect Runtime changes, bridge helpers, and dirty inputs in any declared owner make prior evidence stale.
 */
import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fileURLToPath, pathToFileURL } from "node:url";

import { fingerprintTestInputs } from "#src/infrastructure/testing-evidence/fingerprint.js";

const temporaryDirectories = [];
async function temporaryDirectory() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "repoatlas-input-fingerprint-"));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))));

const fixtureSuite = { id: "bridge-check", owner: "technical:bridge", runner: "external", runnerVersion: "1",
  cwd: ".", files: { include: ["tests/**/*.test.js"], exclude: [] }, timeoutMs: 1000, environment: "node",
  command: { executable: "node", args: ["bridge.py", "--project=bridge/Bridge.csproj", "--config", "bridge/config.json"] },
  prerequisites: [{ cwd: "bridge", argv: ["python3", "preflight.py"] }] };

describe("testing input fingerprints", () => {
  it("fingerprints every analyzer runtime source, including its own implementation", async () => {
    const root = await temporaryDirectory();
    const analyzerRoot = path.join(root, "packages/analyzer");
    const sourceRoot = path.join(analyzerRoot, "src");
    const fingerprintSource = path.join(sourceRoot, "infrastructure/testing-evidence/fingerprint.js");
    await mkdir(path.dirname(fingerprintSource), { recursive: true });
    const originalManifest = '{"type":"module","imports":{"#src/*":"./src/*"}}\n';
    await writeFile(path.join(analyzerRoot, "package.json"), originalManifest);
    await writeFile(path.join(sourceRoot, "testing-quality.js"), "export const quality = true;\n");
    await copyFile(fileURLToPath(new URL("../../../../src/infrastructure/testing-evidence/fingerprint.js", import.meta.url)), fingerprintSource);
    const runtimeSource = path.join(sourceRoot, "infrastructure/testing/runtime-inputs.js");
    await mkdir(path.dirname(runtimeSource), { recursive: true });
    await copyFile(fileURLToPath(new URL("../../../../src/infrastructure/testing/runtime-inputs.js", import.meta.url)), runtimeSource);

    const copied = await import(`${pathToFileURL(fingerprintSource).href}?copy=${Date.now()}`);
    const runtime = await import(pathToFileURL(runtimeSource).href);
    const initialInputs = await runtime.testingRuntimeInputs();
    expect(initialInputs.map(({ path: inputPath }) => inputPath)).toEqual([...initialInputs.map(({ path: inputPath }) => inputPath)].sort());
    expect(initialInputs).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "adapter:package.json" }),
      expect.objectContaining({ path: "adapter:src/infrastructure/testing-evidence/fingerprint.js" }),
      expect.objectContaining({ path: "adapter:src/testing-quality.js" }),
    ]));
    const externalRuntimeFile = path.join(root, "outside-runtime.js");
    await writeFile(externalRuntimeFile, "export const outside = true;\n");
    const linkedRuntimeFile = path.join(sourceRoot, "linked-runtime.js");
    await symlink(externalRuntimeFile, linkedRuntimeFile);
    await expect(runtime.testingRuntimeInputs()).rejects.toMatchObject({ code: "TEST_RUNTIME_SYMLINK_UNSUPPORTED" });
    await rm(linkedRuntimeFile);

    const repository = path.join(root, "repository");
    await mkdir(path.join(repository, "src"), { recursive: true });
    await mkdir(path.join(repository, "tests"), { recursive: true });
    await writeFile(path.join(repository, "package.json"), "{}\n");
    await writeFile(path.join(repository, "src/app.js"), "export const value = 1;\n");
    const system = { owners: [{ owner: "package:app", sourceRoots: ["src"], testRoot: "tests" }] };
    const suite = { id: "app-unit", owner: "package:app", runner: "node-test", runnerVersion: "24", cwd: ".",
      files: { include: ["tests/**/*.test.js"], exclude: [] }, timeoutMs: 1000, environment: "node" };
    const fingerprint = async () => (await copied.fingerprintTestInputs({ root: repository, system, suite })).value;
    const originalFingerprint = await fingerprint();
    const withNodeOptions = await copied.fingerprintTestInputs({ root: repository, system, suite, environment: { NODE_OPTIONS: "--conditions=production" } });
    expect(withNodeOptions.value).not.toBe(originalFingerprint);
    const analyzerManifest = path.join(analyzerRoot, "package.json");
    await writeFile(analyzerManifest, '{"type":"module","runtimeInput":true}\n');
    const withChangedManifest = await fingerprint();
    expect(withChangedManifest).not.toBe(originalFingerprint);
    await writeFile(analyzerManifest, originalManifest);
    expect(await fingerprint()).toBe(originalFingerprint);

    const addedSource = path.join(sourceRoot, "infrastructure/new-runtime.js");
    await mkdir(path.dirname(addedSource), { recursive: true });
    await writeFile(addedSource, "export const state = 'first';\n");
    const withAddedSource = await fingerprint();
    expect(withAddedSource).not.toBe(originalFingerprint);
    const runtimeEntries = await runtime.testingRuntimeInputs();
    expect(runtimeEntries.find(({ path: inputPath }) => inputPath === "adapter:src/infrastructure/new-runtime.js").sha256)
      .toBe(createHash("sha256").update("export const state = 'first';\n").digest("hex"));

    await writeFile(addedSource, "export const state = 'changed';\n");
    const withChangedSource = await fingerprint();
    expect(withChangedSource).not.toBe(withAddedSource);

    await rm(addedSource);
    expect(await fingerprint()).toBe(originalFingerprint);
  });

  it("hashes command and prerequisite files plus all declared owners' source and test roots", async () => {
    const root = await temporaryDirectory();
    for (const directory of ["bridge", "bridge/src", "bridge/tests", "other/src", "other/tests", "docs/backlog"]) {
      await mkdir(path.join(root, directory), { recursive: true });
    }
    await writeFile(path.join(root, "package.json"), "{}\n");
    await writeFile(path.join(root, "docs/backlog/plans.md"), "documentation only\n");
    await writeFile(path.join(root, "bridge.py"), "print('bridge v1')\n");
    await writeFile(path.join(root, "bridge-helper.py"), "VALUE = 1\n");
    await writeFile(path.join(root, "bridge/Bridge.csproj"), "<Project />\n");
    await writeFile(path.join(root, "bridge/Directory.Build.props"), "<Project />\n");
    await writeFile(path.join(root, "bridge/config.json"), "{}\n");
    await writeFile(path.join(root, "bridge/preflight.py"), "print('ready')\n");
    await writeFile(path.join(root, "bridge/src/implementation.cs"), "class Implementation {}\n");
    await writeFile(path.join(root, "bridge/tests/bridge.test.js"), "test('bridge', () => {});\n");
    await writeFile(path.join(root, "other/src/owner.js"), "export const owner = 'other-v1';\n");
    await writeFile(path.join(root, "other/tests/owner.test.js"), "test('other owner', () => {});\n");
    const system = { owners: [
      { owner: "technical:bridge", sourceRoots: ["bridge/src"], testRoot: "bridge/tests" },
      { owner: "package:other", sourceRoots: ["other/src"], testRoot: "other/tests" },
    ] };
    const suite = { ...fixtureSuite, cwd: "." };
    const fingerprint = async () => fingerprintTestInputs({ root, system, suite });

    const initial = await fingerprint();
    expect(initial.inputs.map(({ path: inputPath }) => inputPath)).toEqual(expect.arrayContaining([
      "bridge.py", "bridge-helper.py", "bridge/Bridge.csproj", "bridge/config.json", "bridge/preflight.py",
      "bridge/Directory.Build.props", "bridge/src/implementation.cs", "bridge/tests/bridge.test.js", "other/src/owner.js", "other/tests/owner.test.js",
    ]));
    expect(initial.inputs.some(({ path: inputPath }) => inputPath.startsWith("docs/backlog/"))).toBe(false);

    await writeFile(path.join(root, "bridge.py"), "print('bridge v2')\n");
    const changedBridge = await fingerprint();
    expect(changedBridge.value).not.toBe(initial.value);

    await writeFile(path.join(root, "other/src/owner.js"), "export const owner = 'other-v2';\n");
    const changedOtherOwner = await fingerprint();
    expect(changedOtherOwner.value).not.toBe(changedBridge.value);
  });
});
