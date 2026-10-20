import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ESLint } from "eslint";
import { afterAll, describe, expect, it } from "vitest";
import { lintDiagnostics } from "@/analysis/lint-diagnostics.js";
import { createConfig } from "@/config/create-config.js";
import { lintMessageRegistry } from "@/registry/index.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-react-hooks-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const sources = {
  "src/features/orders/ui/components/conditional.tsx": `import { useEffect, useState } from "react";
export function ConditionalView({ enabled, value }) {
  if (enabled) useState(0);
  useEffect(() => { console.log(value); }, []);
  return null;
}`,
  "src/features/orders/ui/components/effect.tsx": `import { useEffect } from "react";
export function EffectView({ value }) {
  useEffect(() => { console.log(value); }, []);
  return null;
}`,
};
for (const [file, source] of Object.entries(sources)) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), source);
}

async function diagnostics(rules = {}) {
  const eslint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: createConfig({ config: {
      root,
      alias: "@",
      paths: { source: "src", features: "src/features", packages: null, tests: null, tsconfig: null },
      typescript: { manifest: [], projects: [], lintProject: null },
      rules,
    } }),
  });
  const results = await eslint.lintFiles(Object.keys(sources));
  expect(results.every(({ fatalErrorCount }) => fatalErrorCount === 0)).toBe(true);
  return lintDiagnostics(results, { kind: "eslint", root, registry: lintMessageRegistry, ruleControls: rules })
    .filter(({ ruleId }) => ["REACT-001", "REACT-002"].includes(ruleId));
}

describe("React hook rules through the shipped configuration", () => {
  it("detects conditional hook calls and missing reactive dependencies", async () => {
    const result = await diagnostics();
    expect(new Set(result.map(({ ruleId }) => ruleId))).toEqual(new Set(["REACT-001", "REACT-002"]));
  });

  it("applies severity, disabling, and file exceptions by public rule ID", async () => {
    const result = await diagnostics({
      "REACT-001": { severity: "warning" },
      "REACT-002": false,
    });
    expect(result.length).toBeGreaterThan(0);
    expect(result.every(({ ruleId, severity }) => ruleId === "REACT-001" && severity === "warning")).toBe(true);

    const excepted = await diagnostics({
      "REACT-001": { exceptions: ["src/features/orders/ui/components/conditional.tsx"] },
      "REACT-002": { severity: "info", exceptions: ["src/features/orders/ui/components/effect.tsx"] },
    });
    expect(excepted).toHaveLength(1);
    expect(excepted[0]).toMatchObject({
      ruleId: "REACT-002",
      severity: "info",
      location: { file: "src/features/orders/ui/components/conditional.tsx" },
    });
  });
});
