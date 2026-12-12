/*
 * @scenario-id monoatlas-analyzer-providers-source-directory
 * @targets package:analyzer
 * @scenario passes only when the default src path is a directory
 * @flow Create bounded repository fixtures → run the provider adapter → inspect facts, results, and evidence.
 * @expect The analyzer reports the verified result: passes only when the default src path is a directory
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { checkSourceDirectory } from "#src/features/analysis/infrastructure/adapters/out/checks/source-directory.js";

const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-source-dir-"));
  roots.push(root);
  return root;
}

describe("STRUCTURE-001 source-directory provider", () => {
  it("passes only when the default src path is a directory", () => {
    const root = createRoot();
    expect(checkSourceDirectory({ root })).toMatchObject([
      {
        ruleId: "STRUCTURE-001",
        severity: "error",
        certainty: "deterministic",
        evidence: { directory: "src" },
      },
    ]);

    fs.writeFileSync(path.join(root, "src"), "not a directory");
    expect(checkSourceDirectory({ root })).toHaveLength(1);

    fs.rmSync(path.join(root, "src"));
    fs.mkdirSync(path.join(root, "src"));
    expect(checkSourceDirectory({ root })).toEqual([]);
  });

  it("supports a custom directory, severity, disabling, and exceptions", () => {
    const root = createRoot();
    fs.mkdirSync(path.join(root, "client/source"), { recursive: true });
    const configured = {
      "STRUCTURE-001": {
        severity: "warning",
        options: { directory: "client/source" },
      },
    };

    expect(checkSourceDirectory({ root, ruleControls: configured })).toEqual([]);
    fs.rmSync(path.join(root, "client/source"), { recursive: true });
    expect(checkSourceDirectory({ root, ruleControls: configured })[0].severity).toBe(
      "warning",
    );
    expect(
      checkSourceDirectory({
        root,
        ruleControls: { "STRUCTURE-001": false },
      }),
    ).toEqual([]);
    expect(
      checkSourceDirectory({
        root,
        ruleControls: {
          "STRUCTURE-001": { exceptions: ["src"] },
        },
      }),
    ).toEqual([]);
  });

  it("can inherit a nonstandard detected source root", () => {
    const root = createRoot();
    fs.mkdirSync(path.join(root, "client/src"), { recursive: true });

    expect(
      checkSourceDirectory({ root, defaultDirectory: "client/src" }),
    ).toEqual([]);
  });

  it("rejects invalid custom directory paths", () => {
    const root = createRoot();
    for (const directory of ["", "../src", "/src", "src/**"]) {
      expect(() =>
        checkSourceDirectory({
          root,
          ruleControls: {
            "STRUCTURE-001": { options: { directory } },
          },
        }),
      ).toThrow(/STRUCTURE-001.*directory/);
    }
    expect(() =>
      checkSourceDirectory({
        root,
        ruleControls: {
          "STRUCTURE-001": { options: { unknown: true } },
        },
      }),
    ).toThrow(/unknown key/);
  });
});
