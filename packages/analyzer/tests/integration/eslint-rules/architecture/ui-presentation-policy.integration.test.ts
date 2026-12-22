/*
 * @scenario-id monoatlas-ui-presentation-policy-recognizers
 * @targets package:analyzer
 * @scenario recognizes proven UI policy operations and respects lexical bindings
 * @flow Lint static and dynamic candidate operations with per-file policies.
 * @expect Only proven forbidden operations produce diagnostics.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Linter } from "eslint";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { drainRuleObservations, ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { hostPreferenceRule, presentationSignalRule, styleBehaviorSelectorRule } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-presentation-policy.js";

import { eslintPlugin } from "../eslint-compat.js";

let fixtureRoot: string;
beforeAll(() => {
  fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-ui-imports-"));
  for (const name of ["host", "ui"]) {
    const directory = path.join(fixtureRoot, "node_modules", name);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "index.js"), "export const detector = () => {}; export const useLayout = () => {}; export const Catalog = () => {};\n");
  }
  fs.mkdirSync(path.join(fixtureRoot, "src/ui"), { recursive: true });
  fs.writeFileSync(path.join(fixtureRoot, "src/ui/detector.ts"), "export function readSignal() {}\n");
  fs.writeFileSync(path.join(fixtureRoot, "src/ui/sink.ts"), "export function useKey() {}\nexport function Component() {}\n");
});

afterAll(() => fs.rmSync(fixtureRoot, { recursive: true, force: true }));

function lint(code: string, rule: "selector" | "signal" | "preference", options?: object, filename = "src/ui/view.js", root = fixtureRoot) {
  const rules = { selector: styleBehaviorSelectorRule, signal: presentationSignalRule, preference: hostPreferenceRule };
  return new Linter(root ? { cwd: root } : undefined).verify(code, [{
    languageOptions: { ecmaVersion: "latest", sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { ui: eslintPlugin(rules) },
    settings: { monoatlas: { ...(root ? { root } : {}) } },
    rules: { [`ui/${rule}`]: options ? ["error", options] : "error" },
  }], { filename: path.resolve(root, filename) }).map(item => item.messageId);
}

describe("UI presentation policy AST recognizers", () => {
  it("proves stylesheet binding and DOM receiver through immutable aliases", () => {
    expect(lint(`
      import styles from './media.module.css';
      const cls = styles.mediaLayout;
      const root = document.querySelector('main');
      const { lineupFooter: footer } = styles;
      document.querySelector(\`.\${footer}\`);
      document.querySelector(\`.\${styles.foo}\${dynamic}\`);
      root.querySelector(\`.\${cls}\`);
      document.querySelectorAll('.' + styles['mediaAiming']);
      function other(document, styles) { document.querySelector(styles.foo); }
      thing.querySelector(styles.mediaLayout);
      const x = <div className={styles.mediaLayout} />;
    `, "selector")).toEqual(["selector", "selector", "selector"]);
  });
  it("matches declared globals and imported sources without confusing shadowed bindings", () => {
    expect(lint(`
      import { detector as detect } from 'host';
      const measure = window.matchMedia;
      measure('(orientation: landscape)');
      detect();
      window.matchMedia('(prefers-reduced-motion)');
      function f(window, detect) { window.matchMedia('(orientation: landscape)'); detect(); }
    `, "signal", { signals: [
      { source: { kind: "global", name: "matchMedia" }, operation: "call", firstArgument: ["(orientation: landscape)"] },
      { source: { kind: "import", module: "host", export: "detector" }, operation: "call", firstArgument: null },
    ] })).toEqual(["signal", "signal"]);
  });
  it("honors the projected owner scope, allowed paths and nested exclusions", () => {
    const options = { decision: { signals: [{ source: { kind: "global", name: "innerWidth" }, operation: "read", firstArgument: null, allowed: [{ owner: "package:ui", paths: ["src/ui/allowed"] }] }] }, scope: [{ owner: "package:ui", paths: ["src/ui"], excludedPaths: ["src/ui/nested"] }] };
    expect(lint("window.innerWidth;", "signal", options, "src/ui/view.js")).toEqual(["signal"]);
    expect(lint("window.innerWidth;", "signal", options, "src/ui/allowed/view.js")).toEqual([]);
    expect(lint("window.innerWidth;", "signal", options, "src/ui/nested/view.js")).toEqual([]);
  });
  it("reports reserved keys only at configured sinks", () => {
    expect(lint(`
      import { useLayout as layout, Catalog as Component } from 'ui';
      import * as components from 'ui';
      const key = 'host:key';
      localStorage.getItem(key);
      layout({ storageKey: enabled ? key : 'other' });
      function f(localStorage, key) { localStorage.getItem('host:key'); layout({storageKey:key}); }
      const message = 'host:key';
      const element = <Component entryLayouts={{ storageKey: key }} />;
      const Alias = Component;
      const another = <Alias entryLayouts={{ storageKey: key }} />;
      const namespaced = <components.Catalog entryLayouts={{ storageKey: key }} />;
    `, "preference", { keys: [{ match: { kind: "exact", value: "host:key" } }], sinks: [
      { source: { kind: "web-storage", method: "getItem" }, argument: 0, propertyPath: [] },
      { source: { kind: "import", module: "ui", export: "useLayout" }, argument: 0, propertyPath: ["storageKey"] },
      { source: { kind: "jsx-prop", module: "ui", export: "Catalog" }, prop: "entryLayouts", propertyPath: ["storageKey"] },
    ] })).toEqual(["preference", "preference", "preference", "preference", "preference"]);
  });
  it("resolves static imported constants through aliases and barrels without confusing missing or shadowed bindings", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-ui-constants-"));
    try {
      fs.writeFileSync(path.join(root, "keys.ts"), `const base = "host:key"; export const KEY = base as const; const HIDDEN = "host:key";`);
      fs.writeFileSync(path.join(root, "barrel.ts"), `import { KEY } from "./keys"; export const publicKey = KEY;`);
      fs.writeFileSync(path.join(root, "reexport.ts"), `export { publicKey as forwarded } from "./barrel";`);
      fs.writeFileSync(path.join(root, "other.ts"), `export const KEY = "host:key";`);
      fs.writeFileSync(path.join(root, "ambiguous.ts"), `export * from "./keys"; export * from "./other";`);
      fs.writeFileSync(path.join(root, "default.ts"), `export default "host:key";`);
      const options = { keys: [{ match: { kind: "exact", value: "host:key" } }], sinks: [{ source: { kind: "web-storage", method: "getItem" }, argument: 0, propertyPath: [] }] };
      vi.stubEnv(ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE, "1");
      expect(lint(`
        import { forwarded as local } from './reexport';
        import defaultKey from './default';
        import { KEY as ambiguous } from './ambiguous';
        import * as keys from './keys';
        import { HIDDEN } from './keys';
        import { missing } from './missing';
        localStorage.getItem(local);
        localStorage.getItem(keys.KEY);
        localStorage.getItem(defaultKey);
        localStorage.getItem(ambiguous);
        localStorage.getItem(HIDDEN);
        localStorage.getItem(missing);
        function f(local) { localStorage.getItem(local); }
      `, "preference", options, path.join(root, "consumer.js"), root)).toEqual(["preference", "preference", "preference"]);
      expect(drainRuleObservations()).toEqual([expect.objectContaining({ ruleId: "BOUNDARY-075", scope: expect.objectContaining({ coverage: "unknown", description: expect.stringContaining("dynamic key") }) })]);
    } finally { drainRuleObservations(); vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }); }
  });

  it("resolves configured local detector and sink source modules", () => {
    const signals = { signals: [{ source: { kind: "import", module: "./detector", export: "readSignal" }, operation: "call", firstArgument: null }] };
    expect(lint(`import { readSignal as run } from "./detector"; const alias = run; alias(); function shadow(run) { run(); }`, "signal", signals)).toEqual(["signal"]);
    const options = { keys: [{ match: { kind: "exact", value: "host:key" } }], sinks: [
      { source: { kind: "import", module: "./sink", export: "useKey" }, argument: 0, propertyPath: [] },
      { source: { kind: "jsx-prop", module: "./sink", export: "Component" }, prop: "storageKey", propertyPath: [] },
    ] };
    expect(lint(`import { useKey as use, Component } from "./sink"; const alias = use; alias("host:key"); const ComponentAlias = Component; const view = <ComponentAlias storageKey="host:key" />;`, "preference", options)).toEqual(["preference", "preference"]);
  });
  it("keeps unresolved configured detector and sink imports unknown", () => {
    vi.stubEnv(ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE, "1");
    try {
      const detectorOptions = { signals: [{ source: { kind: "import", module: "missing-detector", export: "detector" }, operation: "call", firstArgument: null }] };
      expect(lint(`import { detector as detect } from "missing-detector"; const alias = detect; alias();`, "signal", detectorOptions)).toEqual([]);
      expect(drainRuleObservations()).toEqual([expect.objectContaining({ ruleId: "BOUNDARY-074", scope: expect.objectContaining({ coverage: "unknown", description: expect.stringContaining("import could not be resolved") }) })]);
      const options = { keys: [{ match: { kind: "exact", value: "host:key" } }], sinks: [
        { source: { kind: "import", module: "missing-ui", export: "useLayout" }, argument: 0, propertyPath: [] },
        { source: { kind: "jsx-prop", module: "missing-ui", export: "Catalog" }, prop: "entryLayouts", propertyPath: ["storageKey"] },
      ] };
      expect(lint(`import { useLayout as use, Catalog } from "missing-ui"; const alias = use; alias("host:key"); const view = <Catalog entryLayouts={{ storageKey: "host:key" }} />;`, "preference", options)).toEqual([]);
      expect(drainRuleObservations()).toEqual([expect.objectContaining({ ruleId: "BOUNDARY-075", scope: expect.objectContaining({ coverage: "unknown", description: expect.stringContaining("import could not be resolved") }) })]);
    } finally { drainRuleObservations(); vi.unstubAllEnvs(); }
  });

});
