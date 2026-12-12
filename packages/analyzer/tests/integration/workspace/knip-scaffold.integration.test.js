/*
 * @scenario-id monoatlas-analyzer-workspace-knip-scaffold
 * @targets package:analyzer
 * @scenario maps workspace public exports to source entries and scopes each project
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: maps workspace public exports to source entries and scopes each project
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { ensureCustomRulesScaffold } from "#src/features/seed/infrastructure/adapters/out/workspace/scaffold.js";

const temporaryRoots = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-knip-scaffold-"));
  temporaryRoots.push(root);
  return root;
}

function writeJson(root, file, value) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`);
}

function writeFile(root, file, contents = "") {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
}

describe("Knip scaffold", () => {
  it("maps workspace public exports to source entries and scopes each project", () => {
    const root = createRoot();
    writeJson(root, "package.json", {
      private: true,
      workspaces: [
        "client",
        "server",
        "extension",
        "packages/*",
        "packages/adapters/*",
      ],
    });
    writeJson(root, "client/package.json", {
      name: "browser-app",
      private: true,
      dependencies: { react: "*" },
    });
    writeJson(root, "server/package.json", { name: "api", private: true });
    writeJson(root, "extension/package.json", {
      name: "browser-extension",
      private: true,
    });
    writeJson(root, "packages/jpk-domain/package.json", {
      name: "@example/domain",
      exports: {
        ".": { types: "./dist/index.d.ts", import: "./dist/index.js" },
        "./canonical": {
          types: "./dist/canonical/index.d.ts",
          import: "./dist/canonical/index.js",
        },
      },
    });
    writeJson(root, "packages/jpk-domain/tsconfig.build.json", {
      compilerOptions: { rootDir: "src", outDir: "dist" },
    });
    writeJson(root, "packages/adapters/spine/package.json", {
      name: "@example/spine",
      exports: { ".": "./src/index.ts" },
    });

    writeFile(root, "client/index.html", '<script type="module" src="/src/main.tsx"></script>');
    writeFile(root, "client/src/main.tsx", "export {};\n");
    writeFile(root, "client/src/unused.ts", "export {};\n");
    writeFile(root, "packages/jpk-domain/src/index.ts", "export {};\n");
    writeFile(root, "packages/jpk-domain/src/canonical/index.ts", "export {};\n");
    writeFile(root, "packages/jpk-domain/src/internal.ts", "export {};\n");
    writeFile(root, "packages/adapters/spine/src/index.ts", "export {};\n");

    const scaffold = ensureCustomRulesScaffold(root);
    const knip = JSON.parse(
      fs.readFileSync(path.join(scaffold.directory, "knip.json"), "utf8"),
    );

    expect(knip.ignoreWorkspaces).toEqual(["server", "extension"]);
    expect(Object.keys(knip.workspaces)).toEqual([
      "client",
      "packages/adapters/spine",
      "packages/jpk-domain",
    ]);
    expect(knip.workspaces.client).toEqual({
      entry: ["src/main.tsx"],
      project: ["src/**/*.{js,mjs,cjs,jsx,ts,tsx,mts,cts}"],
    });
    expect(knip.workspaces["packages/jpk-domain"]).toEqual({
      entry: ["src/index.ts", "src/canonical/index.ts"],
      project: ["src/**/*.{js,mjs,cjs,jsx,ts,tsx,mts,cts}"],
    });
    expect(knip.workspaces["packages/adapters/spine"]).toEqual({
      entry: ["src/index.ts"],
      project: ["src/**/*.{js,mjs,cjs,jsx,ts,tsx,mts,cts}"],
    });
    expect(knip.workspaces.client.entry).not.toContain("src/**/*.ts");

    const scaffoldReadme = fs.readFileSync(
      path.join(scaffold.directory, "README.md"),
      "utf8",
    );
    expect(scaffoldReadme).toContain("Package workspaces are discovered");
    expect(scaffoldReadme).toContain("tools.knip.project: auto");
    expect(scaffoldReadme).toContain("Package policy belongs to each package owner.");
  });
});
