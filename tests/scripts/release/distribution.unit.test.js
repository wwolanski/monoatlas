import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { packageArchive } from "../../../scripts/acceptance/package-archive.mjs";
import { declarationEntries, digest, verifyContents } from "../../../scripts/release/packed-artifacts.mjs";

const scratch = [];
function temporaryRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-control-"));
  scratch.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of scratch.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const target = name => ({ types: "./dist/" + name + ".d.ts", default: "./dist/" + name + ".js" });

function fixture() {
  const dir = temporaryRoot();
  const files = [];
  function write(file, contents, mode = 0o644) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), contents);
    if (!file.startsWith("src/")) files.push({ path: file, mode });
  }
  write("package.json", JSON.stringify({
    name: "@monoatlas/cli", bin: { matlas: "./bin/matlas.js" },
    imports: { "#cli/*": "./dist/*" }, exports: { ".": target("run-cli") },
  }));
  write("bin/matlas.js", "#!/usr/bin/env node\n", 0o755);
  write("README.md", "CLI");
  write("src/run-cli.ts", "export const x = 1;");
  for (const name of ["run-cli.js", "run-cli.d.ts"]) {
    write("dist/" + name, "//# sourceMappingURL=" + name + ".map\n");
    write("dist/" + name + ".map", JSON.stringify({
      file: name, sources: ["../src/run-cli.ts"], sourcesContent: ["export const x = 1;"],
    }));
  }
  return { dir, files, check: () => verifyContents({ name: "cli", files }, dir, dir) };
}

describe("packed distribution", () => {
  it("keeps the validated candidate and rejects an archive changed before installation", () => {
    const dir = temporaryRoot();
    const filename = path.join(dir, "cli.tgz");
    fs.writeFileSync(filename, "candidate");
    const artifact = { name: "cli", filename: "cli.tgz", sha256: digest(filename) };
    fs.writeFileSync(path.join(dir, "distribution.json"), JSON.stringify({ artifacts: [artifact] }));
    fs.writeFileSync(path.join(dir, "cli-files.json"), "[]");
    expect(packageArchive("cli", dir, dir).filename).toBe(filename);
    fs.appendFileSync(filename, "changed");
    expect(() => packageArchive("cli", dir, dir)).toThrow(/Candidate changed/);
  });

  it("deduplicates shared declarations and keeps the separate browser registry", () => {
    const registry = { browser: target("browser"), ...target("registry") };
    const manifest = { name: "@monoatlas/analyzer", exports: { "./registry": registry, "./same": target("registry") } };
    const entries = declarationEntries(manifest);
    expect(entries.size).toBe(2);
    expect(entries.get("./dist/registry.d.ts")).toHaveLength(2);
    expect(entries.get("./dist/browser.d.ts")).toEqual([{ specifier: "@monoatlas/analyzer/registry", environment: "browser" }]);
    registry.browser.types = "./dist/registry.d.ts";
    expect(() => declarationEntries(manifest)).toThrow("@monoatlas/analyzer/registry");
  });

  it.each(["dist/run-cli.js", "dist/run-cli.d.ts", "dist/run-cli.js.map", "dist/run-cli.d.ts.map"])(
    "requires packed %s even with source present", file => {
      const { check, files } = fixture();
      expect(check().name).toBe("@monoatlas/cli");
      files.splice(files.findIndex(item => item.path === file), 1);
      expect(check).toThrow(/Missing/);
    },
  );

  it("rejects source leaks, missing bin permission and unusable maps", () => {
    const { dir, check, files } = fixture();
    files.push({ path: "src/run-cli.ts" });
    expect(check).toThrow(/Unexpected packed/);
    files.pop();
    const bin = files.find(item => item.path === "bin/matlas.js");
    bin.mode = 0o644;
    expect(check).toThrow(/executable mode/);
    bin.mode = 0o755;
    fs.writeFileSync(path.join(dir, "dist/run-cli.js.map"), JSON.stringify({ file: "run-cli.js", sources: ["/checkout/src.ts"] }));
    expect(check).toThrow(/Unusable map/);
  });
});
