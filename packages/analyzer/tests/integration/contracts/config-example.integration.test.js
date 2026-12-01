/*
 * @scenario-id repoatlas-analyzer-contracts-config-example
 * @targets package:analyzer
 * @scenario loads unchanged through the real configuration reader without requiring example source files
 * @flow Read the declared public contract → inspect or exercise the consumer-facing package boundary → compare its result.
 * @expect The analyzer reports the verified result: loads unchanged through the real configuration reader without requiring example source files
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { loadConfig } from "@repoatlas/analyzer/config";

const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-config-example-"));
  roots.push(root);
  return root;
}

describe("public configuration example", () => {
  it("loads unchanged through the real configuration reader without requiring example source files", () => {
    const consumer = temporaryRoot();
    fs.mkdirSync(path.join(consumer, ".repoatlas"), { recursive: true });
    fs.writeFileSync(path.join(consumer, "package.json"), JSON.stringify({
      name: "config-example-consumer", private: true, version: "1.0.0",
    }));

    fs.copyFileSync(new URL("../../../config.example.yaml", import.meta.url), path.join(consumer, ".repoatlas", "config.yaml"));
    const config = loadConfig(consumer);
    expect(config.root).toBe(consumer);
    expect(config.tooling.paths.features).toBe("client/src/features");
    expect(config.model.applications[0].paths.units).toBe("client/src/features");
    expect(fs.existsSync(path.join(consumer, "client", "src", "features"))).toBe(false);
  });
});
