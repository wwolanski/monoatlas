import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { assessTestExecutionPolicy } from "#src/features/testing/domain/test-execution-policy.js";
import { recognizeTestExecutionPolicy } from "#src/features/testing/infrastructure/repository/test-execution-policy.js";

const roots: string[] = [];

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-test-policy-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, "apps/client/src"), { recursive: true });
  fs.mkdirSync(path.join(root, "apps/client/tests"), { recursive: true });
  return { root, cwd: path.join(root, "apps/client"), file: "apps/client/tests/service.integration.test.ts" };
}

function inspect(source: string) {
  const input = workspace();
  return { ...input, result: recognizeTestExecutionPolicy({ ...input, source, sourceRoots: ["apps/client/src"] }) };
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("bounded test execution policy recognition", () => {
  it("follows Node server import aliases and constant ports, while ignoring unrelated listen methods", () => {
    const { result } = inspect(`
      import { createServer as createHttpServer } from "node:http";
      const create = createHttpServer;
      const port = 3010;
      const server = create();
      server.listen(port);
      const unrelated = { listen(_port: number) {} };
      unrelated.listen(3001);
    `);

    expect(result.facts.filter(({ kind }) => kind === "listen")).toMatchObject([
      { kind: "listen", port: { status: "fixed", value: 3010 }, line: 6 },
    ]);
    expect(assessTestExecutionPolicy(result.facts, 1).map(({ ruleId }) => ruleId)).toEqual(["TEST-038"]);
  });

  it("recognizes safe port zero and unresolved dynamic ports without turning the latter into a violation", () => {
    const { result } = inspect(`
      import { createServer } from "node:net";
      const server = createServer();
      server.listen({ port: 0 });
      server.listen(readPort());
    `);

    expect(assessTestExecutionPolicy(result.facts, 1)).toMatchObject([
      { ruleId: "TEST-038", status: "unknown" },
    ]);
  });

  it("follows filesystem aliases, recognizes mkdtemp isolation, and resolves writes through symlinks", () => {
    const input = workspace();
    fs.symlinkSync(path.join(input.root, "apps/client/src"), path.join(input.root, "apps/client/tests/src-link"), "dir");
    const result = recognizeTestExecutionPolicy({ ...input, sourceRoots: ["apps/client/src"], source: `
      import { promises as files } from "node:fs";
      import { mkdtempSync, writeFileSync } from "node:fs";
      import { join } from "node:path";
      import { tmpdir } from "node:os";
      const write = files.writeFile;
      const privateRoot = mkdtempSync(join(tmpdir(), "monoatlas-private-"));
      writeFileSync(join(privateRoot, "out.json"), "{}");
      writeFileSync(join(__dirname, "src-link", "generated.ts"), "source");
      await write(join(process.cwd(), "report.json"), "{}");
      writeFileSync(computeTarget(), "?");
    ` });

    const writes = result.facts.filter((fact) => fact.kind === "write");
    expect(writes).toMatchObject([
      { kind: "write", target: "private" },
      { kind: "write", target: "source-root" },
      { kind: "write", target: "shared" },
      { kind: "write", target: "unknown" },
    ]);
    expect(assessTestExecutionPolicy(result.facts, 1).map(({ ruleId, status }) => [ruleId, status])).toEqual([
      ["TEST-041", "violation"],
      ["TEST-039", "violation"],
      ["TEST-039", "unknown"],
      ["TEST-041", "unknown"],
    ]);
  });

  it("follows only straight-line temporary-directory helpers with a verified mkdtemp return", () => {
    const { result } = inspect(`
      import { mkdtemp, writeFile } from "node:fs/promises";
      import { tmpdir } from "node:os";
      import { join } from "node:path";
      async function makeScratchRoot() {
        const directory = await mkdtemp(join(tmpdir(), "monoatlas-helper-contract-"));
        return directory;
      }
      async function createArtifacts() {
        const root = await makeScratchRoot();
        await writeFile(join(root, "result.json"), "{}");
      }
      async function maybeScratchRoot() {
        if (Math.random() > 0) return mkdtemp(join(tmpdir(), "maybe-private-"));
        return tmpdir();
      }
      async function writeUnknownTarget() {
        await writeFile(join(await maybeScratchRoot(), "result.json"), "{}");
      }
    `);

    expect(result.facts.filter((fact) => fact.kind === "write")).toMatchObject([
      { kind: "write", target: "private" },
      { kind: "write", target: "unknown" },
    ]);
    expect(assessTestExecutionPolicy(result.facts, 1).map(({ ruleId, status }) => [ruleId, status])).toEqual([
      ["TEST-039", "unknown"], ["TEST-041", "unknown"],
    ]);
  });

  it("recognizes process environment mutation only in concurrent test bodies and honors sequential overrides", () => {
    const { result } = inspect(`
      import { describe, it as testCase, vi as vitest } from "vitest";
      describe.concurrent("batch", () => {
        testCase("changes env", () => { process.env.MODE = "parallel"; vitest.stubEnv("MODE", "parallel"); });
        testCase.sequential("isolated", () => { delete process.env.MODE; });
      });
    `);

    expect(result.facts.filter(({ kind }) => kind === "environment-mutation")).toHaveLength(2);
    expect(assessTestExecutionPolicy(result.facts, 1)).toMatchObject([
      { ruleId: "TEST-040", status: "violation" },
      { ruleId: "TEST-040", status: "violation" },
    ]);
  });

  it("recognizes global clock, global object, and cwd changes in concurrent cases and inherited hooks", () => {
    const { result } = inspect(`
      import process from "node:process";
      import { beforeEach, describe, it, vi as clock } from "vitest";
      describe("outer", () => {
        beforeEach(() => { process.chdir("/tmp"); });
        describe.concurrent("parallel", () => {
          it("changes shared state", () => {
            clock.useFakeTimers();
            globalThis.featureFlag = true;
            clock.stubGlobal("location", {});
          });
          it.sequential("stays local", () => { clock.useFakeTimers(); });
        });
      });
    `);

    const stateFacts = result.facts.filter((fact) => fact.kind === "state-isolation");
    expect(stateFacts).toMatchObject([
      { kind: "state-isolation", ruleId: "TEST-052", concurrent: "yes", operation: "process.chdir()" },
      { kind: "state-isolation", ruleId: "TEST-050", concurrent: "yes", operation: "vi.useFakeTimers()" },
      { kind: "state-isolation", ruleId: "TEST-051", concurrent: "yes" },
      { kind: "state-isolation", ruleId: "TEST-051", concurrent: "yes", operation: "vi.stubGlobal()" },
    ]);
    expect(assessTestExecutionPolicy(result.facts, 1).map(({ ruleId, status }) => [ruleId, status])).toEqual([
      ["TEST-052", "violation"],
      ["TEST-050", "violation"],
      ["TEST-051", "violation"],
      ["TEST-051", "violation"],
    ]);
  });

  it("recognizes nested matlas checks only from complete Node child-process argument arrays", () => {
    const { result } = inspect(`
      import { execFile as runFile, spawn } from "node:child_process";
      const args = ["./node_modules/.bin/matlas", "check"];
      runFile(process.execPath, args);
      spawn("node", ["./node_modules/@monoatlas/cli/bin/matlas.js", "check", "--workers", "4"]);
      spawn("node", makeArguments());
      spawn("node", ["unrelated-script.js"]);
      spawn(globalThis.process.execPath, ["--input-type=module"]);
    `);

    expect(result.facts.filter(({ kind }) => kind === "nested-analysis")).toMatchObject([
      { kind: "nested-analysis", command: "matlas-check", args: { status: "complete", values: ["./node_modules/.bin/matlas", "check"] } },
      { kind: "nested-analysis", command: "matlas-check", args: { status: "complete" } },
      { kind: "nested-analysis", command: "unknown", args: { status: "incomplete" } },
    ]);
    expect(assessTestExecutionPolicy(result.facts, 2).map(({ ruleId, status }) => [ruleId, status])).toEqual([
      ["TEST-044", "violation"],
      ["TEST-044", "violation"],
      ["TEST-044", "unknown"],
    ]);
  });
});
