/*
 * @scenario-id monoatlas-analyzer-config-react-hook-rules
 * @targets package:analyzer
 * @scenario activates exactly the stable preset with matching public default severities
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: activates exactly the stable preset with matching public default severities
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ESLint, type Linter } from "eslint";
import reactHooks from "eslint-plugin-react-hooks";
import { afterAll, describe, expect, it } from "vitest";

import { lintDiagnostics } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { eslintConfigForFile } from "#tests/support/eslint-config.js";

import { createFixtureConfig } from "../../support/create-config.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-react-hooks-"));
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
  "src/features/orders/ui/components/static-component.tsx": `export function Parent() {
  function Child() { return <span />; }
  return <Child />;
}`,
  "src/features/orders/ui/components/incompatible-library.tsx": `import { useForm } from "react-hook-form";
export function Form() { const form = useForm(); return <span>{form.watch("name")}</span>; }`,
  "src/features/orders/ui/components/mutable-prop.jsx": `export function MutableProp({ obj }) {
  obj.value = "changed";
  return <span />;
}`,
  "src/features/orders/ui/components/invalid-use-memo.tsx": `import { useMemo } from "react";
function calculate() { return 1; }
export function InvalidUseMemo() {
  const value = useMemo(calculate, []);
  return <span>{value}</span>;
}`,
  "src/features/orders/ui/components/global-reassignment.tsx": `let renderCount = 0;
export function GlobalReassignment() {
  renderCount += 1;
  return <span>{renderCount}</span>;
}`,
  "src/features/orders/ui/components/ref-during-render.tsx": `import { useRef } from "react";
export function RefDuringRender() {
  const value = useRef("value");
  return <span>{value.current}</span>;
}`,
  "src/features/orders/ui/components/state-in-effect.tsx": `import { useEffect, useState } from "react";
export function StateInEffect() {
  const [, setValue] = useState(0);
  useEffect(() => { setValue(1); }, []);
  return null;
}`,
  "src/features/orders/ui/components/try-catch-jsx.tsx": `export function TryCatchJsx() {
  try { return <Child />; } catch { return null; }
}`,
  "src/features/orders/ui/components/impure-render.tsx": `export function ImpureRender() { return <span>{Math.random()}</span>; }`,
  "src/features/orders/ui/components/state-in-render.tsx": `import { useState } from "react";
export function StateInRender() {
  const [, setValue] = useState(0);
  setValue(1);
  return null;
}`,
  "src/features/orders/ui/components/unsupported-syntax.tsx": `export function UnsupportedSyntax() {
  eval("1 + 1");
  return <span />;
}`,
  "src/features/orders/ui/components/dynamic-gating.tsx": `export function DynamicGating() {
  "use memo if(flag)";
  "use memo if(other)";
  return <span />;
}`,
  "src/features/orders/ui/components/valid.tsx": `import { useCallback, useMemo, useState } from "react";
export function Valid({ value }) {
  const [count] = useState(0);
  const label = useMemo(() => value, [value]);
  const onClick = useCallback(() => label, [label]);
  return <button onClick={onClick}>{label}{count}</button>;
}`,
  "src/features/orders/ui/components/use-impure-value.ts": `import { useState } from "react";
export function useImpureValue() {
  const [value] = useState(0);
  return value + Math.random();
}`,
  "src/features/orders/ui/components/valid-history.tsx": `import { useState } from "react";
export function History({ value }) {
  const [previous, setPrevious] = useState(value);
  if (value !== previous) setPrevious(value);
  return <span>{previous}</span>;
}`,
  "src/features/orders/ui/components/valid-measurement.tsx": `import { useLayoutEffect, useRef, useState } from "react";
export function Measurement() {
  const element = useRef(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    if (element.current) setHeight(element.current.getBoundingClientRect().height);
  }, []);
  return <div ref={element}>{height}</div>;
}`,
};
for (const [file, source] of Object.entries(sources)) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), source);
}

function configuredLinter(rules = {}, extendConfig?: (input: { config: Linter.Config[] }) => Linter.Config[]) {
  return new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: createFixtureConfig({ config: {
      root,
      alias: "@",
      paths: { source: "src", features: "src/features", packages: null, tests: null, tsconfig: null },
      typescript: { manifest: [], projects: [], lintProject: null },
      rules,
    }, ...(extendConfig ? { extension: { extendConfig } } : {}) }),
  });
}

async function diagnostics(rules = {}, extendConfig?: (input: { config: Linter.Config[] }) => Linter.Config[]) {
  const eslint = configuredLinter(rules, extendConfig);
  const results = await eslint.lintFiles(Object.keys(sources));
  expect(results.every(({ fatalErrorCount }) => fatalErrorCount === 0)).toBe(true);
  return lintDiagnostics(results, { kind: "eslint", root, registry: lintMessageRegistry, ruleControls: rules })
    .filter(({ ruleId }) => /^REACT-/.test(ruleId));
}

describe("React hook rules through the shipped configuration", () => {
  it("activates exactly the stable preset with matching public default severities", async () => {
    const config = await eslintConfigForFile(configuredLinter(), "src/features/orders/ui/components/valid.tsx");
    const active = Object.keys(config.rules).filter((rule) => rule.startsWith("monoatlas-react-hooks/") &&
      !/--monoatlas-(error|warning)$/.test(rule) && config.rules[rule][0] !== 0);
    const expected = Object.keys(reactHooks.configs.flat.recommended.rules)
      .map((rule) => rule.replace("react-hooks/", "monoatlas-react-hooks/"));
    expect(active.sort()).toEqual(expected.sort());
    const definitions = Object.values(lintMessageRegistry.react);
    for (const definition of definitions.filter(item => item.provider === "oxlint")) {
      expect(config.rules[definition.executors[0].rule]).toBeUndefined();
    }
    for (const definition of definitions.filter(item => item.provider !== "oxlint")) {
      expect(definition.provider).toBe("eslint-plugin-react-hooks");
      expect(config.rules[definition.executors[0].rule][0]).toBe(definition.defaultSeverity === "error" ? 2 : 1);
    }
  });

  it("reports real violations from the stable compiler rules and accepts a valid component", async () => {
    const result = await diagnostics();
    const byFile = new Map(result.map(({ ruleId, location }) => [location?.file, ruleId]));
    expect(new Set(result.map(({ ruleId }) => ruleId))).toEqual(new Set([
      "REACT-003", "REACT-006", "REACT-007", "REACT-008", "REACT-010", "REACT-011", "REACT-012",
      "REACT-013", "REACT-014", "REACT-017", "REACT-022", "REACT-032", "REACT-037",
    ]));
    expect(result.some(({ ruleId, location }) => ruleId === "REACT-017" && location?.file === "src/features/orders/ui/components/conditional.tsx")).toBe(true);
    expect(byFile.get("src/features/orders/ui/components/effect.tsx")).toBe("REACT-022");
    expect(byFile.get("src/features/orders/ui/components/static-component.tsx")).toBe("REACT-003");
    expect(byFile.get("src/features/orders/ui/components/incompatible-library.tsx")).toBe("REACT-006");
    expect(byFile.get("src/features/orders/ui/components/mutable-prop.jsx")).toBe("REACT-007");
    expect(byFile.get("src/features/orders/ui/components/invalid-use-memo.tsx")).toBe("REACT-032");
    expect(byFile.get("src/features/orders/ui/components/global-reassignment.tsx")).toBe("REACT-008");
    expect(byFile.get("src/features/orders/ui/components/ref-during-render.tsx")).toBe("REACT-037");
    expect(byFile.get("src/features/orders/ui/components/state-in-effect.tsx")).toBe("REACT-010");
    expect(byFile.get("src/features/orders/ui/components/try-catch-jsx.tsx")).toBe("REACT-011");
    expect(byFile.get("src/features/orders/ui/components/impure-render.tsx")).toBe("REACT-012");
    expect(byFile.get("src/features/orders/ui/components/state-in-render.tsx")).toBe("REACT-013");
    expect(result.find(({ ruleId }) => ruleId === "REACT-014")).toMatchObject({ severity: "warning", certainty: "static-approximation" });
    expect(result.every(({ ruleId, certainty }) =>
      certainty === (["REACT-017", "REACT-018", "REACT-019", "REACT-020", "REACT-021", "REACT-022", "REACT-023",
        "REACT-024", "REACT-025", "REACT-026", "REACT-027", "REACT-028", "REACT-029", "REACT-030", "REACT-031"]
        .includes(ruleId) ? "deterministic" : "static-approximation"),
    )).toBe(true);
    expect(byFile.has("src/features/orders/ui/components/valid.tsx")).toBe(false);
    expect(byFile.has("src/features/orders/ui/components/valid-history.tsx")).toBe(false);
    expect(byFile.has("src/features/orders/ui/components/valid-measurement.tsx")).toBe(false);
    expect(byFile.get("src/features/orders/ui/components/use-impure-value.ts")).toBe("REACT-012");
  });

  it("applies public severity, disabling and file exceptions to compiler diagnostics", async () => {
    const result = await diagnostics({
      "REACT-006": { severity: "error" },
      "REACT-037": false,
      "REACT-010": { severity: "info" },
      "REACT-012": { exceptions: ["src/features/orders/ui/components/impure-render.tsx"] },
    });
    expect(result.find(({ ruleId }) => ruleId === "REACT-006")).toMatchObject({ severity: "error" });
    expect(result.some(({ ruleId }) => ruleId === "REACT-037")).toBe(false);
    expect(result.find(({ ruleId }) => ruleId === "REACT-010")).toMatchObject({ severity: "info" });
    expect(result.filter(({ ruleId }) => ruleId === "REACT-012")).toMatchObject([
      { location: { file: "src/features/orders/ui/components/use-impure-value.ts" } },
    ]);
  });

  it("applies severity, disabling, and file exceptions by public rule ID", async () => {
    const result = await diagnostics({
      "REACT-017": { severity: "warning" },
      "REACT-022": false,
    });
    expect(result.length).toBeGreaterThan(0);
    expect(result.every(({ ruleId, severity }) => ruleId !== "REACT-022" && (ruleId !== "REACT-017" || severity === "warning"))).toBe(true);

    const excepted = await diagnostics({
      "REACT-017": { exceptions: ["src/features/orders/ui/components/conditional.tsx"] },
      "REACT-022": { severity: "info", exceptions: ["src/features/orders/ui/components/effect.tsx"] },
    });
    expect(excepted.some(({ ruleId, location }) => ruleId === "REACT-017" && location?.file === "src/features/orders/ui/components/conditional.tsx")).toBe(false);
    expect(excepted.some(({ ruleId, location }) => ruleId === "REACT-022" && location?.file === "src/features/orders/ui/components/effect.tsx")).toBe(false);
    expect(excepted.find(({ ruleId, location }) => ruleId === "REACT-022" && location?.file === "src/features/orders/ui/components/conditional.tsx")).toMatchObject({ severity: "info" });
  });

  it("reports malformed dynamic gating directives when its valid plugin option enables that check", async () => {
    const result = await diagnostics({}, ({ config }) => [...config, {
      files: ["src/**/*.tsx"],
      rules: {
        "monoatlas-react-hooks/gating": ["error", { dynamicGating: { source: "./gating-runtime" } }],
      },
    }]);
    expect(result.filter(({ ruleId }) => ruleId === "REACT-016")).toMatchObject([
      { ruleId: "REACT-016", certainty: "deterministic", location: { file: "src/features/orders/ui/components/dynamic-gating.tsx" } },
    ]);
  });
});
