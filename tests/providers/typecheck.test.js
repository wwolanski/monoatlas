import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runTypecheck } from "@/providers/typecheck.js";

const temporaryRoots = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function createRoot(prefix) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temporaryRoots.push(root);
  return root;
}

describe("typecheck provider", () => {
  it("reports a TypeScript error and respects an exception", () => {
    const root = createRoot("repoatlas-typecheck-");
    fs.mkdirSync(path.join(root, "src"));
    fs.writeFileSync(
      path.join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          target: "ES2020",
          module: "ESNext",
          moduleResolution: "Bundler",
          skipLibCheck: true,
        },
        include: ["src/**/*.ts"],
      }),
    );
    fs.writeFileSync(
      path.join(root, "src/broken.ts"),
      "const count: string = 42;\nexport { count };\n",
    );

    const diagnostics = runTypecheck({ root, project: "tsconfig.json" });
    const typeError = diagnostics.find(
      (diagnostic) => diagnostic.provider.rule === "TS2322",
    );

    expect(typeError).toMatchObject({
      ruleId: "TYPECHECK-001",
      capability: "code.types.valid",
      severity: "error",
      certainty: "deterministic",
      location: { file: "src/broken.ts" },
      evidence: { code: 2322 },
    });
    expect(
      runTypecheck({
        root,
        project: "tsconfig.json",
        ruleControls: {
          "TYPECHECK-001": { exceptions: ["src/broken.ts"] },
        },
      }),
    ).toEqual([]);
    expect(
      runTypecheck({
        root,
        project: "tsconfig.json",
        ruleControls: { "TYPECHECK-001": false },
      }),
    ).toEqual([]);
  });
});
