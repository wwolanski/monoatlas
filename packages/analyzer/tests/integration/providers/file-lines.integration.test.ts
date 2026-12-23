/*
 * @scenario-id monoatlas-analyzer-providers-file-lines
 * @targets package:analyzer
 * @scenario detects files over 999 lines and ignores test directories and non-code files
 * @flow Create bounded repository fixtures → run the provider adapter → inspect facts, results, and evidence.
 * @expect The analyzer reports the verified result: detects files over 999 lines and ignores test directories and non-code files
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { checkFileLines } from "#src/features/analysis/composition/operations/file-lines.js";

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-file-lines-"));
  temporaryRoots.push(root);
  return root;
}

function writeLines(root: string, relativePath: string, count: number) {
  const file = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    Array.from({ length: count }, (_, index) => `line ${index + 1}`).join("\n"),
  );
}

describe("QUALITY-001 file-lines provider", () => {
  it("uses repository selection for an automatic walk and keeps explicit file inputs", () => {
    const root = createRoot();
    fs.writeFileSync(path.join(root, ".gitignore"), "*.generated.js\n!keep.generated.js\n");
    for (const file of ["tracked.generated.js", "ignored.generated.js", "keep.generated.js"]) writeLines(root, file, 3);
    expect(spawnSync("git", ["init", "-q"], { cwd: root }).status).toBe(0);
    expect(spawnSync("git", ["add", "-f", "tracked.generated.js"], { cwd: root }).status).toBe(0);
    const controls = { "QUALITY-001": { options: { maxLines: 2 } } };
    const selected = checkFileLines({ root, ruleControls: controls });
    expect(selected.map(({ location }) => location?.file).sort()).toEqual(["keep.generated.js", "tracked.generated.js"]);
    const explicit = checkFileLines({ root, respectGitignore: true, files: ["ignored.generated.js"], ruleControls: controls });
    expect(explicit.map(({ location }) => location?.file)).toEqual(["ignored.generated.js"]);
  });
  it("detects files over 999 lines and ignores test directories and non-code files", () => {
    const root = createRoot();
    writeLines(root, "too-long.js", 1_000);
    fs.appendFileSync(path.join(root, "too-long.js"), "\n");
    writeLines(root, "at-limit.ts", 999);
    for (const directory of ["test", "tests", "__tests__"]) {
      writeLines(root, `${directory}/too-long.js`, 1_000);
    }
    writeLines(root, "client/dist/assets/bundle.js", 1_000);
    for (const extension of ["json", "md", "yaml"]) {
      writeLines(root, `too-long.${extension}`, 1_000);
    }

    const diagnostics = checkFileLines({
      root,
      ignores: ["**/dist/**"],
    });

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      ruleId: "QUALITY-001",
      severity: "warning",
      certainty: "heuristic",
      message: expect.stringMatching(/Split it only if .*keep it together and document a QUALITY-001 exception/),
      location: { file: "too-long.js", line: 1, column: 1 },
      measured: {
        value: 1_000,
        unit: "lines",
        warningThreshold: 999,
      },
    });
  });

  it("respects maxLines and severity controls", () => {
    const root = createRoot();
    writeLines(root, "small.js", 3);

    const diagnostics = checkFileLines({
      root,
      ruleControls: {
        "QUALITY-001": {
          options: { maxLines: 2 },
          severity: "info",
        },
      },
    });

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      severity: "info",
      measured: { value: 3, warningThreshold: 2 },
    });
  });

  it("rejects undocumented options", () => {
    const root = createRoot();
    expect(() =>
      checkFileLines({
        root,
        ruleControls: {
          "QUALITY-001": { options: { undocumented: true } },
        },
      }),
    ).toThrow(/QUALITY-001.*unknown key/);
  });

  it("respects disabled rules and file exceptions", () => {
    const root = createRoot();
    writeLines(root, "disabled.js", 1_000);
    writeLines(root, "legacy.js", 1_000);

    expect(
      checkFileLines({
        root,
        ruleControls: { "QUALITY-001": false },
      }),
    ).toEqual([]);
    expect(
      checkFileLines({
        root,
        ruleControls: {
          "QUALITY-001": { exceptions: ["legacy.js"] },
        },
      }),
    ).toHaveLength(1);
    expect(
      checkFileLines({
        root,
        ruleControls: {
          "QUALITY-001": { exceptions: ["disabled.js", "legacy.js"] },
        },
      }),
    ).toEqual([]);
  });
});

it("limits workspace measurements and exceptions to the declared owner inventory", () => {
  const repositoryRoot = createRoot();
  const files = ["api/src/a.ts", "api/src/b.ts", "api/src/fixtures/f.ts", "api/src/ignored.ts", "lib/src/a.ts"];
  for (const file of files) writeLines(repositoryRoot, file, 3);
  const observed: string[] = [];
  const diagnostics = checkFileLines({
    root: path.join(repositoryRoot, "api"), repositoryRoot, files, ignores: ["api/src/ignored.ts"],
    ruleControls: { "QUALITY-001": { options: { maxLines: 2 }, exceptions: ["api/src/b.ts"] } },
    onEvidence(paths) { observed.push(...paths); },
  });
  expect(diagnostics.map(({ location }) => location?.file)).toEqual(["api/src/a.ts"]);
  expect(observed).toEqual(["api/src/a.ts"]);
});
