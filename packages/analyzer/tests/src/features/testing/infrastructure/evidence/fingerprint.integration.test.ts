/**
 * @scenario-id analyzer-testing-input-fingerprints
 * @targets package:analyzer#responsibility:src/features/testing/infrastructure/evidence
 * @scenario Testing evidence fingerprints cover runtime implementation and all declared execution inputs.
 * @flow Analyzer runtime sources and owner inputs → command and prerequisite paths → stable evidence fingerprint.
 * @expect Runtime changes, bridge helpers, and dirty inputs in any declared owner make prior evidence stale.
 */
import { execFileSync } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { copyFile, cp, mkdir, mkdtemp, rm, stat, symlink, utimes, rename, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { diffTestingInputs } from "#src/features/testing/domain/testing-input-diff.js";
import { createTestInputFingerprintSession, fingerprintTestInputs, fingerprintTestInputsCheckpoint, fingerprintTestInputsMany } from "#src/features/testing/infrastructure/evidence/fingerprint.js";
import { fingerprintInputs } from "#src/features/testing/infrastructure/runner/contract.js";
import type { testingRuntimeInputs } from "#src/features/testing/infrastructure/runner/runtime-inputs.js";
import { testingSuite } from "#tests/support/testing-system.js";

type Measurement = Parameters<NonNullable<Parameters<typeof createTestInputFingerprintSession>[0]["onMeasurement"]>>[0];
const temporaryDirectories: string[] = [];
async function temporaryDirectory() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "monoatlas-input-fingerprint-"));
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
    const sourceRoot = path.join(analyzerRoot, "dist");
    const require = createRequire(import.meta.url);
    const builtFingerprint = require.resolve("#src/features/testing/infrastructure/evidence/fingerprint.js");
    const builtDist = path.resolve(path.dirname(builtFingerprint), "../../../..");
    const fingerprintSource = path.join(sourceRoot, "features/testing/infrastructure/evidence/fingerprint.js");
    await mkdir(path.dirname(fingerprintSource), { recursive: true });
    await cp(builtDist, sourceRoot, { recursive: true });
    await symlink(path.resolve("node_modules"), path.join(root, "node_modules"), "dir");
    const originalManifest = '{"type":"module","imports":{"#src/*":"./dist/*"}}\n';
    await writeFile(path.join(analyzerRoot, "package.json"), originalManifest);
    await writeFile(path.join(sourceRoot, "testing-quality.js"), "export const quality = true;\n");
    await copyFile(builtFingerprint, fingerprintSource);
    const runtimeSource = path.join(sourceRoot, "features/testing/infrastructure/runner/runtime-inputs.js");
    await mkdir(path.dirname(runtimeSource), { recursive: true });
    await copyFile(require.resolve("#src/features/testing/infrastructure/runner/runtime-inputs.js"), runtimeSource);

    const copied = await import(`${pathToFileURL(fingerprintSource).href}?copy=${Date.now()}`) as { fingerprintTestInputs: typeof fingerprintTestInputs };
    const runtime = await import(pathToFileURL(runtimeSource).href) as { testingRuntimeInputs: typeof testingRuntimeInputs };
    const initialInputs = await runtime.testingRuntimeInputs();
    expect(initialInputs.map(({ path: inputPath }) => inputPath)).toEqual([...initialInputs.map(({ path: inputPath }) => inputPath)].sort());
    expect(initialInputs).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "adapter:package.json" }),
      expect.objectContaining({ path: "adapter:dist/features/testing/infrastructure/evidence/fingerprint.js" }),
      expect.objectContaining({ path: "adapter:dist/testing-quality.js" }),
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
    const policy = { environmentProof: "none" as const, maxWorkers: 2, maxConcurrency: null, budget: null };
    const limited = await copied.fingerprintTestInputs({ root: repository, system, suite: { ...suite, executionPolicy: policy } });
    const lowered = await copied.fingerprintTestInputs({ root: repository, system, suite: { ...suite, executionPolicy: { ...policy, maxWorkers: 1 } } });
    expect(limited.value).not.toBe(originalFingerprint);
    expect(lowered.value).not.toBe(limited.value);
    const withNodeOptions = await copied.fingerprintTestInputs({ root: repository, system, suite, environment: { NODE_OPTIONS: "--conditions=production" } });
    expect(withNodeOptions.value).not.toBe(originalFingerprint);
    const analyzerManifest = path.join(analyzerRoot, "package.json");
    await writeFile(analyzerManifest, '{"type":"module","runtimeInput":true}\n');
    const withChangedManifest = await fingerprint();
    expect(withChangedManifest).not.toBe(originalFingerprint);
    await writeFile(analyzerManifest, originalManifest);
    expect(await fingerprint()).toBe(originalFingerprint);

    const addedSource = path.join(sourceRoot, "features/testing/infrastructure/new-runtime.js");
    await mkdir(path.dirname(addedSource), { recursive: true });
    await writeFile(addedSource, "export const state = 'first';\n");
    const withAddedSource = await fingerprint();
    expect(withAddedSource).not.toBe(originalFingerprint);
    const runtimeEntries = await runtime.testingRuntimeInputs();
    expect(runtimeEntries.find(({ path: inputPath }) => inputPath === "adapter:dist/features/testing/infrastructure/new-runtime.js")?.sha256)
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

  it("separates report moves, tracked selection, HEAD and declared environment changes", async () => {
    const root = await temporaryDirectory();
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com",
      "-c", "commit.gpgsign=false", ...args], { cwd: root });
    git("init", "--quiet");
    const report = ".monoatlas/reports/status.md";
    const archived = ".monoatlas/reports/archive/status.md";
    await mkdir(path.dirname(path.join(root, archived)), { recursive: true });
    await writeFile(path.join(root, report), "first");
    git("add", report);
    git("commit", "-qm", "report");
    const fingerprint = (value = "first") => fingerprintTestInputs({ root, suite: { id: "node", runner: "node-test",
      coverage: { mode: "none" }, environmentVariables: { MODE: { classification: "public" } } }, environment: { MODE: value } });
    const initial = await fingerprint();
    await rename(path.join(root, report), path.join(root, archived));
    const moved = await fingerprint();
    expect(diffTestingInputs(initial, moved)).toMatchObject({ added: [archived], removed: [report], metadataFields: [] });
    git("add", "-A");
    const staged = await fingerprint();
    expect(diffTestingInputs(moved, staged)).toMatchObject({ modified: ["repository:selection"], metadataFields: [] });
    git("commit", "-qm", "archive");
    const committed = await fingerprint();
    expect(diffTestingInputs(staged, committed)).toMatchObject({ metadataFields: ["revision"] });
    const environment = diffTestingInputs(committed, await fingerprint("private-mode"));
    expect(environment).toMatchObject({ added: [], removed: [], modified: [], metadataFields: ["environment"] });
    expect(JSON.stringify(environment)).not.toContain("private-mode");
    const command = () => fingerprintTestInputs({ root, suite: { ...fixtureSuite, command: { executable: "cat", args: [archived] } } });
    const declared = await command();
    await writeFile(path.join(root, archived), "second");
    expect(diffTestingInputs(declared, await command())).toMatchObject({ modified: [archived] });
    await writeFile(path.join(root, ".monoatlas/config.yaml"), "catalogVersion: 1");
    expect(diffTestingInputs(committed, await fingerprint())).toMatchObject({ added: [".monoatlas/config.yaml"], modified: [archived] });
  });

  it("invalidates evidence when Git selection rules or tracked membership change while retaining ignored fixtures", async () => {
    const root = await temporaryDirectory();
    execFileSync("git", ["init", "--quiet"], { cwd: root });
    await mkdir(path.join(root, "src"), { recursive: true });
    await writeFile(path.join(root, ".gitignore"), "src/real-fixture.json\n");
    await writeFile(path.join(root, "src/real-fixture.json"), "{\"fixture\":1}\n");
    const system = { owners: [{ owner: "package:app", sourceRoots: ["src"], testRoot: "tests" }] };
    const fingerprint = () => fingerprintTestInputs({ root, system, suite: { id: "app", cwd: "." } });

    const initial = await fingerprint();
    expect(initial.inputs).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "src/real-fixture.json" }),
      expect.objectContaining({ path: "repository:selection", status: "git" }),
    ]));
    const disabledPolicy = await fingerprintTestInputs({ root, system, suite: { id: "app", cwd: "." }, respectGitignore: false });
    expect(disabledPolicy.inputs.find(({ path: inputPath }) => inputPath === "repository:selection")?.status).toBe("disabled");
    await writeFile(path.join(root, ".gitignore"), "src/another-fixture.json\n");
    const changedRules = await fingerprint();
    expect(changedRules.value).not.toBe(initial.value);
    expect(changedRules.inputs.find(({ path: inputPath }) => inputPath === "src/real-fixture.json")?.sha256)
      .toBe(initial.inputs.find(({ path: inputPath }) => inputPath === "src/real-fixture.json")?.sha256);

    execFileSync("git", ["add", "-f", "src/real-fixture.json"], { cwd: root });
    const changedMembership = await fingerprint();
    expect(changedMembership.value).not.toBe(changedRules.value);
    expect(changedMembership.inputs.find(({ path: inputPath }) => inputPath === "repository:selection")?.sha256)
      .not.toBe(changedRules.inputs.find(({ path: inputPath }) => inputPath === "repository:selection")?.sha256);
  });

  it("uses the nested repository boundary for test selection and keeps ignored local fixtures", async () => {
    const root = await temporaryDirectory();
    execFileSync("git", ["init", "--quiet"], { cwd: root });
    const nested = path.join(root, "packages/app");
    await mkdir(path.join(nested, "src"), { recursive: true });
    execFileSync("git", ["init", "--quiet"], { cwd: nested });
    await writeFile(path.join(root, ".gitignore"), "src/local-fixture.json\n");
    await writeFile(path.join(nested, ".gitignore"), "src/local-fixture.json\n");
    await writeFile(path.join(nested, "src/local-fixture.json"), "{\"fixture\":1}\n");
    const system = { owners: [{ owner: "package:app", sourceRoots: ["src"], testRoot: "tests" }] };
    const fingerprint = () => fingerprintTestInputs({ root: nested, system, suite: { id: "app", cwd: "." } });
    const initial = await fingerprint();
    expect(initial.inputs.map(({ path: inputPath }) => inputPath)).toContain("src/local-fixture.json");

    await writeFile(path.join(root, ".gitignore"), "src/other-fixture.json\n");
    expect((await fingerprint()).value).toBe(initial.value);
    await writeFile(path.join(nested, ".gitignore"), "src/other-fixture.json\n");
    expect((await fingerprint()).value).not.toBe(initial.value);
  });

  it("ignores the analyzer SQLite cache across repository and command scans while retaining adjacent inputs", async () => {
    const root = await temporaryDirectory();
    execFileSync("git", ["init", "--quiet"], { cwd: root });
    const cache = path.join(root, ".monoatlas/.cache");
    await mkdir(cache, { recursive: true });
    const config = path.join(root, ".monoatlas/config.yaml");
    const adjacent = path.join(cache, "analysis.sqlite.fixture");
    await writeFile(config, "version: 1");
    await writeFile(adjacent, "fixture");
    const fingerprint = () => fingerprintTestInputs({ root, suite: { command: { executable: "node", args: ["."] } } });
    const before = await fingerprint();
    for (const name of ["analysis.sqlite", "analysis.sqlite-wal", "analysis.sqlite-shm", "analysis.sqlite-journal", ".gitignore"]) {
      await writeFile(path.join(cache, name), "runtime");
    }
    expect(await fingerprint()).toEqual(before);
    await writeFile(config, "version: 2");
    await writeFile(adjacent, "changed");
    expect(diffTestingInputs(before, await fingerprint())).toMatchObject({
      added: [], removed: [], modified: [".monoatlas/.cache/analysis.sqlite.fixture", ".monoatlas/config.yaml"],
    });
  });

  it("excludes only ignored .NET outputs from recursive runner inputs and preserves explicit files", async () => {
    const root = await temporaryDirectory();
    execFileSync("git", ["init", "--quiet"], { cwd: root });
    const write = async (file: string, value = "original") => {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), value);
    };
    await write("service/.gitignore", "**/bin/\n**/obj/\n*.local\n");
    await write("service/Core/Core.csproj", "<Project />");
    const inputs = ["service/Core/Code.cs", "service/Core/data.local", "service/Core/obj/explicit.json",
      "service/Core/bin/Release/tracked.dll", "service/scripts/bin/helper", "service/Core/obj/Selected.cs"];
    for (const file of inputs) await write(file);
    execFileSync("git", ["add", "-f", "service/Core/bin/Release/tracked.dll"], { cwd: root });
    const suite = { ...testingSuite({ id: "dotnet", owner: "repository" }), config: null,
      fingerprintRoots: ["service"], fingerprintInputs: ["service/Core/obj/explicit.json"] };
    const snapshot = () => fingerprintInputs(root, suite, ["service/Core/obj/Selected.cs"]);
    const initial = await snapshot();
    await write("service/Core/bin/Release/Core.dll");
    await write("service/Core/obj/project.assets.json");
    expect(await snapshot()).toEqual(initial);
    for (const file of inputs) await write(file, "changed");
    expect(diffTestingInputs(initial, await snapshot())?.modified).toEqual([...inputs].sort());
    await write("service/.gitignore", "");
    expect((await snapshot()).inputs.map(({ path }) => path)).toContain("service/Core/bin/Release/Core.dll");
  });

  it("keeps ignored build products out of owner and prerequisite scans without hiding execution inputs", async () => {
    const root = await temporaryDirectory();
    execFileSync("git", ["init", "--quiet"], { cwd: root });
    const write = async (file: string, value = "original") => {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), value);
    };
    await write("service/.gitignore", "/release/\n/.cache/\n**/bin/\n**/obj/\n*.local\n");
    await write("service/Core/Core.csproj", "<Project />");
    const inputs = ["service/Core/Code.cs", "service/Core/data.local", "service/scripts/release/package.js",
      "service/release/tracked.txt", "service/release/config.json", "service/Core/obj/explicit.json", "service/tools/bin/run.js"];
    for (const file of inputs) await write(file);
    execFileSync("git", ["add", "-f", "service/release/tracked.txt"], { cwd: root });
    const system = { owners: [{ root: "service", sourceRoots: ["service/Core"], testRoot: "service/tests" }] };
    const suite = { config: "service/release/config.json", command: { executable: "node", args: ["service/Core/obj/explicit.json"] },
      prerequisites: [{ cwd: ".", argv: ["npm", "run", "build", "--prefix", "service"] }] };
    const checkpoint = () => fingerprintTestInputsCheckpoint({ root, system, requests: [{ suite }] });
    const before = await checkpoint();
    for (const file of ["service/release/.build-123/package.json", "service/release/runtime/app.dll",
      "service/.cache/fixture/take.json", "service/.cache/wire.json", "service/release/archive.tar.gz", "service/Core/obj/project.assets.json", "service/Core/bin/Debug/app.dll"]) await write(file);
    expect(await checkpoint()).toEqual(before);
    for (const file of inputs) await write(file, "changed");
    expect(diffTestingInputs(before.generationFingerprint, (await checkpoint()).generationFingerprint)).toMatchObject({
      added: [], removed: [], modified: [...inputs].sort(),
    });
  });

  it("shares one content base and runtime collection across 49 verify overlays with identical results", async () => {
    const root = await temporaryDirectory();
    await mkdir(path.join(root, "src"));
    await mkdir(path.join(root, "tests"));
    const contents = { "package.json": "{}\n", "package-lock.json": "{\"lockfileVersion\":3}\n",
      "src/app.js": "export const value = 1;\n", "tests/app.test.js": "test('app', () => {});\n" };
    for (const [filename, source] of Object.entries(contents)) await writeFile(path.join(root, filename), source);
    await writeFile(path.join(root, "notes.md"), "not an execution input");
    const system = { owners: [{ sourceRoots: ["src"], testRoot: "tests" }] };
    const suite = { id: "app-unit", runner: "node-test", cwd: ".", files: { include: ["tests/**/*.test.js"], exclude: [] } };
    const requests = Array.from({ length: 49 }, (_, index) => ({ suite, variant: { id: `variant-${index}` } }));
    const measurements: Measurement[] = [];
    const session = createTestInputFingerprintSession({ root, system, environment: {}, onMeasurement: (event) => measurements.push(event) });
    const checkpoint = await session.checkpoint();
    const batch = await checkpoint.fingerprintMany(requests);
    expect(batch).toHaveLength(49);
    expect(new Set(batch.map((entry) => entry.value)).size).toBe(49);
    expect(checkpoint.statistics()).toMatchObject({ enumerations: 1, runtimeCollections: 1, fingerprints: 49,
      commandCollections: 1, repositoryFilesRead: 4, repositoryBytesRead: Object.values(contents).reduce((sum, source) => sum + Buffer.byteLength(source), 0) });
    expect(checkpoint.statistics().contentCacheHits).toBe(49 * 4);
    expect(measurements.filter((entry) => entry.phase === "checkpoint")).toHaveLength(1);
    expect(measurements.at(-1)?.fingerprints).toBe(49);
    expect(batch[0]).toEqual(await fingerprintTestInputs({ root, system, ...requests[0], environment: {} }));
    expect(batch[48]).toEqual((await fingerprintTestInputsMany({ root, system, requests: [requests[48]], environment: {} }))[0]);
    session.close();
    await expect(checkpoint.fingerprint(requests[0])).rejects.toMatchObject({ code: "TEST_FINGERPRINT_CHECKPOINT_RETIRED" });
  });

  it("hashes every byte of a large owner input and observes a same-size change at a new checkpoint", async () => {
    const root = await temporaryDirectory();
    const filename = path.join(root, "payload.bin");
    const bytes = Buffer.alloc(2 * 1024 * 1024 + 7, 42);
    await writeFile(filename, bytes);
    const timestamp = new Date("2026-01-01T00:00:00.000Z");
    await utimes(filename, timestamp, timestamp);
    const session = createTestInputFingerprintSession({ root, system: { owners: [{ sourceRoots: ["."], testRoot: "tests" }] } });
    try {
      const first = await session.checkpoint();
      const before = await first.fingerprint({ suite: {} });
      expect(before.inputs.find(({ path: inputPath }) => inputPath === "payload.bin")?.sha256)
        .toBe(createHash("sha256").update(bytes).digest("hex"));
      bytes[bytes.length - 1] = 1;
      await writeFile(filename, bytes);
      await utimes(filename, timestamp, timestamp);
      const second = await session.checkpoint();
      const after = await second.fingerprint({ suite: {} });
      expect(after.inputs.find(({ path: inputPath }) => inputPath === "payload.bin")?.sha256)
        .toBe(createHash("sha256").update(bytes).digest("hex"));
      expect(diffTestingInputs(before, after)).toMatchObject({ modified: ["payload.bin"] });
      expect(second.statistics()).toMatchObject({ repositoryFilesRead: 1, repositoryBytesRead: bytes.length });
    } finally { session.close(); }
  });

  it("rehashes content at each checkpoint despite unchanged size and mtime and isolates concurrent sessions", async () => {
    const root = await temporaryDirectory();
    for (const directory of ["src", "tests", "scripts", ".monoatlas"]) await mkdir(path.join(root, directory));
    const source = path.join(root, "src/app.js");
    const helper = path.join(root, "scripts/helper.js");
    await writeFile(path.join(root, "package.json"), "{}\n");
    await writeFile(path.join(root, "package-lock.json"), "lock-1");
    await writeFile(path.join(root, ".monoatlas/config.yaml"), "config-1");
    await writeFile(source, "value-1");
    await writeFile(path.join(root, "scripts/runner.js"), "runner-1");
    await writeFile(helper, "helper-1");
    const system = { owners: [{ sourceRoots: ["src"], testRoot: "tests" }] };
    const request = { suite: { id: "app", runner: "external", cwd: ".", command: { executable: "node", args: ["scripts/runner.js"] } } };
    const firstSession = createTestInputFingerprintSession({ root, system, environment: {} });
    const secondSession = createTestInputFingerprintSession({ root, system, environment: {} });
    const originalCheckpoint = await firstSession.checkpoint();
    const original = await originalCheckpoint.fingerprint(request);
    const stableTimestamp = new Date("2026-01-01T00:00:00.000Z");
    await utimes(source, stableTimestamp, stableTimestamp);
    const metadata = await stat(source);
    await writeFile(source, "value-2");
    await utimes(source, metadata.atime, metadata.mtime);
    expect(await stat(source)).toMatchObject({ size: metadata.size, mtimeMs: metadata.mtimeMs });
    const independent = await (await secondSession.checkpoint()).fingerprint(request);
    expect(independent.value).not.toBe(original.value);
    const refreshed = await firstSession.checkpoint();
    expect(await refreshed.fingerprint(request)).toEqual(independent);
    await expect(originalCheckpoint.fingerprint(request)).rejects.toMatchObject({ code: "TEST_FINGERPRINT_CHECKPOINT_RETIRED" });
    let previous = independent;
    for (const mutate of [
      () => writeFile(helper, "helper-2"),
      () => writeFile(path.join(root, ".monoatlas/config.yaml"), "config-2"),
      () => writeFile(path.join(root, "package-lock.json"), "lock-2"),
      () => writeFile(path.join(root, "src/added.js"), "added"),
      () => rename(path.join(root, "src/added.js"), path.join(root, "src/renamed.js")),
      () => rm(path.join(root, "src/renamed.js")),
    ]) {
      await mutate();
      const current = await (await firstSession.checkpoint()).fingerprint(request);
      expect(current.value).not.toBe(previous.value);
      previous = current;
    }
    firstSession.close();
    secondSession.close();
  });

  it("keeps secret HMACs private and suite-specific in a shared checkpoint", async () => {
    const root = await temporaryDirectory();
    await writeFile(path.join(root, "package.json"), "{}");
    const suite = { id: "private", runner: "node-test", environmentVariables: { API_TOKEN: { classification: "secret" } } };
    const requests = [{ suite, variant: { id: "one" } }, { suite, variant: { id: "two" } }];
    await expect(fingerprintTestInputsMany({ root, requests, environment: { API_TOKEN: "private-value" } }))
      .rejects.toMatchObject({ code: "SECRET_ENV_FINGERPRINT_UNAVAILABLE" });
    const fingerprintSecretValue = (value: string) => `keyed:${createHmac("sha256", "private-key").update(value).digest("hex")}`;
    const results = await fingerprintTestInputsMany({ root, requests, environment: { API_TOKEN: "private-value" }, fingerprintSecretValue });
    expect(results[0].execution.environment).toMatchObject({ API_TOKEN: { classification: "secret", fingerprint: fingerprintSecretValue("private-value") } });
    expect(JSON.stringify(results)).not.toContain("private-value");
    const changed = await fingerprintTestInputsMany({ root, requests, environment: { API_TOKEN: "new-private-value" }, fingerprintSecretValue });
    expect(changed[0].value).not.toBe(results[0].value);
    expect(changed[1].value).not.toBe(results[1].value);
  });


  it("shares installed runner manifests within a checkpoint and rehashes same-version toolchain changes", async () => {
    const root = await temporaryDirectory();
    await mkdir(path.join(root, "node_modules/vitest"), { recursive: true });
    await writeFile(path.join(root, "package.json"), "{}");
    const manifest = path.join(root, "node_modules/vitest/package.json");
    await writeFile(manifest, '{"name":"vitest","version":"1","implementation":"first"}');
    const requests = [{ suite: { id: "app", runner: "vitest", coverage: { mode: "none" } }, variant: { id: "first" } },
      { suite: { id: "app", runner: "vitest", coverage: { mode: "none" } }, variant: { id: "second" } }];
    const session = createTestInputFingerprintSession({ root, environment: {} });
    const checkpoint = await session.checkpoint();
    const before = await checkpoint.fingerprintMany(requests);
    expect(checkpoint.statistics().runnerManifestFilesRead).toBe(1);
    expect(before[0].inputs.find((input) => input.path === "runner-package:vitest")).toEqual(
      before[1].inputs.find((input) => input.path === "runner-package:vitest"));
    await writeFile(manifest, '{"name":"vitest","version":"1","implementation":"later"}');
    const after = await (await session.checkpoint()).fingerprintMany(requests);
    expect(after[0].value).not.toBe(before[0].value);
    expect(after[1].value).not.toBe(before[1].value);
    session.close();
  });


  it("checks the complete request union while constructing only the selected compatible fingerprint", async () => {
    const root = await temporaryDirectory();
    for (const directory of ["src", "tests", "first", "second"]) await mkdir(path.join(root, directory));
    await writeFile(path.join(root, "package.json"), "{}");
    await writeFile(path.join(root, "src/source.js"), "source");
    await writeFile(path.join(root, "first/run.js"), "run-first");
    await writeFile(path.join(root, "second/run.js"), "run-second");
    const helper = path.join(root, "second/helper.js");
    await writeFile(helper, "helper-first");
    const system = { owners: [{ sourceRoots: ["src"], testRoot: "tests" }] };
    const requests = Array.from({ length: 49 }, (_, index) => ({ suite: { id: `suite-${index}`, runner: "external", cwd: ".",
      command: { executable: "node", args: [index === 48 ? "second/run.js" : "first/run.js"] },
      environmentVariables: index === 48 ? { API_TOKEN: { classification: "secret" } } : {} }, variant: { id: "default" } }));
    const fingerprintSecretValue = (value: string) => createHmac("sha256", "private-key").update(value).digest("hex");
    const options = { root, system, requests, environment: { API_TOKEN: "private-first" }, fingerprintSecretValue };
    const measurements: Measurement[] = [];
    const initial = await fingerprintTestInputsCheckpoint({ ...options, selectedRequests: [requests[0]], onMeasurement: (event) => measurements.push(event) });
    expect(initial.fingerprints).toEqual([await fingerprintTestInputs({ ...options, ...requests[0] })]);
    expect(measurements.at(-1)).toMatchObject({ fingerprints: 1, generationIdentities: 1, enumerations: 1,
      commandCollections: 2, repositoryFilesRead: 5, runtimeCollections: 1 });
    const repeated = await fingerprintTestInputsCheckpoint({ ...options, selectedRequests: [] });
    expect(repeated).toEqual({ generation: initial.generation, generationFingerprint: initial.generationFingerprint, fingerprints: [] });
    await writeFile(helper, "helper-later");
    const changedOtherSuite = await fingerprintTestInputsCheckpoint({ ...options, selectedRequests: [requests[0]] });
    expect(changedOtherSuite.generation).not.toBe(initial.generation);
    expect(changedOtherSuite.fingerprints).toEqual(initial.fingerprints);
    expect(diffTestingInputs(initial.generationFingerprint, changedOtherSuite.generationFingerprint))
      .toMatchObject({ added: [], removed: [], modified: ["second/helper.js"], metadataChanged: false });
    const changedSecret = await fingerprintTestInputsCheckpoint({ ...options, selectedRequests: [], environment: { API_TOKEN: "private-second" } });
    expect(changedSecret.generation).not.toBe(changedOtherSuite.generation);
    const secretChanges = diffTestingInputs(changedOtherSuite.generationFingerprint, changedSecret.generationFingerprint);
    expect(secretChanges).toMatchObject({ added: [], removed: [], modified: [], metadataChanged: true });
    expect(JSON.stringify(secretChanges)).not.toMatch(/API_TOKEN|private-first|private-second/);
    expect(JSON.stringify(initial)).not.toContain("private-first");
  });

});
