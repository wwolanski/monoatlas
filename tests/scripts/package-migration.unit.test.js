import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { inventory, validator } from "../../scripts/build-output.mjs";

const migration = JSON.parse(fs.readFileSync(new URL("../../scripts/baselines/package-migration.json", import.meta.url), "utf8"));

describe("strict package migration", () => {
  it.each(["analyzer", "cli"])("keeps every remaining JavaScript file and owned declaration in %s accounted for", (pkg) => {
    const root = path.resolve(import.meta.dirname, "../../packages", pkg);
    const files = ["src", "tests"].flatMap((area) => inventory(path.join(root, area)).map(file => area + "/" + file));
    const remaining = files.filter(file => !file.startsWith("tests/fixtures/") &&
      file !== "src/" + validator.replace(/\.js$/, ".d.ts") && /\.(?:m?js|d\.m?ts)$/.test(file));
    const owners = Object.groupBy(remaining, file => {
      const feature = file.split("/features/")[1]?.split("/")[0];
      return pkg + "/" + (feature ?? (file.startsWith("tests/") ? "tests" : file.split("/")[1]));
    });
    const recorded = Object.fromEntries(Object.entries(migration.owners).filter(([owner]) => owner.startsWith(pkg + "/")));
    expect(migration.removeAtStep).toBe(6);
    expect(owners).toEqual(recorded);
    for (const file of files.filter(file => /\.m?ts$/.test(file) && !file.startsWith("tests/fixtures/"))) {
      const source = fs.readFileSync(path.join(root, file), "utf8");
      expect(source, file).not.toMatch(/^\s*\/\/\s*@ts-(?:nocheck|ignore)\b/m);
    }
  });
});
