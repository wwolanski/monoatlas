import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { expect, it } from "vitest";
import { resolveKnipRuntime } from "#src/infrastructure/knip/knip.js";

it("locates the CLI when Knip exports its public entry and hides package.json", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-knip-exports-"));
  try {
    const packageRoot = path.join(root, "node_modules/knip");
    fs.mkdirSync(path.join(packageRoot, "dist"), { recursive: true });
    fs.writeFileSync(path.join(packageRoot, "dist/index.js"), "export {};\n");
    fs.writeFileSync(path.join(packageRoot, "package.json"), JSON.stringify({ name: "knip", version: "6.44.0", type: "module",
      exports: { ".": "./dist/index.js" }, bin: { knip: "bin/knip.js" } }));
    const require = createRequire(path.join(root, "package.json"));
    expect(() => require.resolve("knip/package.json")).toThrow(/not defined by "exports"/);
    expect(resolveKnipRuntime(require)).toEqual({ bin: path.join(packageRoot, "bin/knip.js"), version: "6.44.0" });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
