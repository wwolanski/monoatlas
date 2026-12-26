/*
 * @scenario-id monoatlas-analyzer-eslint-rules-react-provider-adapter
 * @targets package:analyzer
 * @scenario keeps provider routes and registered React IDs in exact agreement
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: keeps provider routes and registered React IDs in exact agreement
 */

import { Linter } from "eslint";
import { describe, expect, it } from "vitest";

import { createReactProviderAdapter, reactProviderMappings } from "#src/features/analysis/infrastructure/eslint/react-provider-adapter.js";
import { reactMessages } from "#src/features/rules/domain/registry/react/index.js";

function lint(code: string, {
  ruleControls = {},
  filename = "/repo/src/App.jsx",
  upstreamRule = "rules-of-hooks",
} = {}) {
  const linter = new Linter({ cwd: "/repo" });
  const plugin = createReactProviderAdapter({ ruleControls, root: "/repo" });
  return linter.verify(code, [{
    files: ["**/*.jsx"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module" },
    plugins: { "monoatlas-react-hooks": plugin },
    rules: { [`monoatlas-react-hooks/${upstreamRule}`]: "error" },
  }], { filename });
}

describe("React upstream adapter", () => {
  it("keeps provider routes and registered React IDs in exact agreement", () => {
    const mappings = Object.values(reactProviderMappings);
    const mappedIds = mappings.flatMap(({ publicIds }) => publicIds).sort();
    const nativeIds = ["REACT-039", "REACT-040", "REACT-041", "REACT-042"];
    expect([...mappedIds, ...nativeIds].sort()).toEqual(Object.keys(reactMessages).sort());
    for (const id of nativeIds) expect(reactMessages[id].provider).toBe("oxlint");

    for (const mapping of mappings) {
      const providerMessageIds = mapping.providerMessageIds ?? {};
      expect(Object.keys(providerMessageIds).every((id) => mapping.publicIds.includes(id))).toBe(true);

      for (const id of mapping.publicIds) {
        const suffixes = providerMessageIds[id];
        const routedMessageIds = suffixes ? suffixes.map((suffix: string) => `${id}::${suffix}`) : [id];
        expect(reactMessages[id].executors[0].messageIds).toEqual(routedMessageIds);
      }
    }
  });

  it("routes rule-of-hooks reports by provider source branch, not rendered prose", () => {
    const order = lint("function App({ flag }) { if (flag) useState(0); return null; }");
    const owner = lint("function helper() { useState(0); }");
    const asyncOwner = lint("async function App() { useState(0); return null; }");
    const useInTry = lint("function App() { try { use(Promise.resolve(1)); } catch {} return null; }");
    expect(order.some(({ messageId }) => messageId?.startsWith("REACT-017::"))).toBe(true);
    expect(owner.some(({ messageId }) => messageId?.startsWith("REACT-018::"))).toBe(true);
    expect(asyncOwner.some(({ messageId }) => messageId?.startsWith("REACT-019::"))).toBe(true);
    expect(useInTry.some(({ messageId }) => messageId?.startsWith("REACT-020::"))).toBe(true);
  });

  it("applies disabled and path-exception controls before forwarding provider reports", () => {
    const source = "function helper() { useState(0); }";
    expect(lint(source, { ruleControls: { "REACT-018": false } })).toEqual([]);
    expect(lint(source, { ruleControls: { "REACT-018": { exceptions: ["src/**"] } } })).toEqual([]);
    expect(lint(source, { ruleControls: { "REACT-018": { exceptions: ["other/**"] } } })
      .some(({ messageId }) => messageId?.startsWith("REACT-018::"))).toBe(true);
  });

  it("routes exhaustive-deps from structured dependency sets and preserves single-route suggestions", () => {
    const missing = "function App({ value }) { useEffect(() => console.log(value), []); return null; }";
    const [report] = lint(missing, { upstreamRule: "exhaustive-deps" });
    expect(report.messageId).toBe("REACT-022::missingDependencies");
    expect(report.suggestions).toHaveLength(1);

    expect(lint(missing, {
      upstreamRule: "exhaustive-deps",
      ruleControls: { "REACT-022": false },
    })).toEqual([]);

    const duplicate = "function App({ value }) { useEffect(() => console.log(value), [value, value]); return null; }";
    expect(lint(duplicate, { upstreamRule: "exhaustive-deps" })[0].messageId)
      .toBe("REACT-023::dependencySets");
  });

  it("splits aggregate memo reports into one missing-dependency and one combined redundant-dependency message", () => {
    const source = `import { useMemo } from "react";
      export function App({ value, needed }) {
        const unused = 1;
        return useMemo(() => value + needed, [1, value, value, unused]);
      }`;
    const reports = lint(source, { upstreamRule: "exhaustive-deps" });
    const missing = reports.find(({ messageId }) => messageId === "REACT-022::missingDependencies");
    const redundant = reports.filter(({ messageId }) => messageId === "REACT-023::dependencySets");

    expect(missing?.message).toContain("missing dependency: 'needed'");
    expect(redundant).toHaveLength(1);
    expect(redundant[0].message).toContain("unnecessary dependency: 'unused'");
    expect(redundant[0].message).toContain("duplicate dependency: 'value'");
    expect(reports.filter(({ messageId }) => messageId === "REACT-023::dependencySets")).toHaveLength(1);
    expect(missing?.suggestions).toBeUndefined();
    expect(redundant[0].suggestions).toBeUndefined();
    const controlled = lint(source, { upstreamRule: "exhaustive-deps", ruleControls: { "REACT-022": false } });
    expect(controlled.some(({ messageId }) => messageId === "REACT-022::missingDependencies")).toBe(false);
    // The provider's aggregate edit also adds the suppressed dependency.
    expect(controlled.find(({ messageId }) => messageId === "REACT-023::dependencySets")?.suggestions).toBeUndefined();
  });

  it.each([
    ["invariant dependencies", "function App() { useEffect(() => {}, [1]); return null; }", "REACT-023::invariantDependency"],
    ["non-array dependencies", "function App({ deps }) { useEffect(() => {}, deps); return null; }", "REACT-024::nonArrayDependencies"],
    ["spread dependencies", "function App({ deps }) { useEffect(() => {}, [...deps]); return null; }", "REACT-024::spreadDependency"],
    ["complex dependencies", "function App({ make }) { useEffect(() => {}, [make()]); return null; }", "REACT-024::complexDependency"],
    ["cleanup ref reads", `import { useEffect, useRef } from "react";
      function App() { const ref = useRef(null); useEffect(() => { return () => { console.log(ref.current); }; }, []); return null; }`, "REACT-026::cleanupRef"],
    ["stale assignments", "function App({ value }) { let previous; useEffect(() => { previous = value; }); return null; }", "REACT-027::staleAssignment"],
    ["missing callback", "function App() { useEffect(); return null; }", "REACT-028::missingCallback"],
    ["unknown callback", "function App({ callback }) { useEffect(callback, []); return null; }", "REACT-029::unknownCallback"],
    ["state update without dependencies", `import { useEffect, useState } from "react";
      function App() { const [, setValue] = useState(0); useEffect(() => { setValue(1); }); return null; }`, "REACT-031::setStateWithoutDependencies"],
  ])("routes %s to its atomic public rule", (_name, source, expected) => {
    expect(lint(source, { upstreamRule: "exhaustive-deps" }).map(({ messageId }) => messageId)).toContain(expected);
  });

  it("routes Effect Event escapes independently from ordinary hook order", () => {
    const source = `import { useEffectEvent } from "react";
      export function App({ value }) { const event = useEffectEvent(() => console.log(value)); event(); return null; }`;
    expect(lint(source).map(({ messageId }) => messageId)).toContain("REACT-021::effectEventEscape");
  });

  it("routes compiler callback failures from structured compiler reasons", () => {
    const invalidMemo = `import { useMemo } from "react";
      export function App() { const value = useMemo((arg) => arg, []); return null; }`;
    expect(lint(invalidMemo, { upstreamRule: "use-memo" })[0].messageId)
      .toBe("REACT-034::memoCallbackParameters");

    const unstableConstruction = `import { useEffect } from "react";
      export function App({ value }) { const options = { value }; useEffect(() => {}, [options]); return null; }`;
    const unstable = lint(unstableConstruction, { upstreamRule: "exhaustive-deps" });
    expect(unstable.some(({ messageId }) => messageId === "REACT-030::unstableConstruction")).toBe(true);
  });
});
