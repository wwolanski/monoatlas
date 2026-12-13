/*
 * @scenario-id monoatlas-analyzer-workspace-style-change-observation
 * @targets package:analyzer
 * @scenario observes scoped CSS and incoming CSS, script, and HTML references without changing source
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: observes scoped CSS and incoming CSS, script, and HTML references without changing source
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { planRepositoryChange, seedWorkspace, validateRepositoryChangePlan } from "@monoatlas/analyzer/workspace";

const roots: string[] = [];
const appScope = { kind: "application", applicationId: "client" };

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-style-change-observation-"));
  roots.push(root);
  seedWorkspace(root, {
    featureName: "orders",
    applications: { client: { kind: "react-client", root: "client" } },
    architecture: { version: 2, extensions: { "global-styles": false }, features: { orders: {} } },
  });
  return root;
}

function write(root: string, relative: string, contents: string) {
  const absolute = path.join(root, relative);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, contents);
  return absolute;
}

function planStyles(root: string) {
  return planRepositoryChange({ root, change: {
    kind: "configure-architecture",
    scope: appScope,
    extensions: { "global-styles": true },
    decisions: { "global-style-organization": "split" },
  } });
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("global styles change observation", () => {
  it("observes scoped CSS and incoming CSS, script, and HTML references without changing source", () => {
    const root = createRoot();
    const globals = "client/src/shared/ui/styles/globals.css";
    const tokens = "client/src/shared/ui/styles/tokens.css";
    const reset = "client/src/shared/ui/styles/reset.css";
    const module = "client/src/shared/ui/styles/theme.module.css";
    const baseModule = "client/src/shared/ui/styles/base.module.css";
    const script = "client/src/main.tsx";
    const html = "client/index.html";
    write(root, globals, '@import "./tokens.css";\n:root { --theme: dark; }\n');
    write(root, tokens, '@import "./reset.css";\n');
    write(root, reset, "* { box-sizing: border-box; }\n");
    write(root, module, '.theme { composes: base from "./base.module.css"; }\n');
    write(root, baseModule, ".base { color: inherit; }\n");
    write(root, script, 'import "./shared/ui/styles/globals.css";\n');
    write(root, html, '<link rel="stylesheet" href="/src/shared/ui/styles/globals.css">\n');
    const before = new Map([globals, tokens, reset, module, baseModule, script, html].map((file) => [file, fs.readFileSync(path.join(root, file))]));

    const plan = planStyles(root);
    const paths = new Set(plan.preconditions.map((entry) => entry.path));
    expect(plan.contractTransition?.id).toBe("global-styles");
    expect(plan.scope.path).toBe("client/src/shared/ui/styles");
    for (const file of [globals, tokens, reset, module, baseModule, script, html]) expect(paths.has(file), file).toBe(true);
    expect(plan.preconditions.find((entry) => entry.path === globals)).toMatchObject({ kind: "file", fingerprint: expect.any(String) });
    expect(plan.impact.imports).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: globals, specifier: "./tokens.css", kind: "css-import", target: tokens }),
      expect.objectContaining({ path: tokens, specifier: "./reset.css", kind: "css-import", target: reset }),
      expect.objectContaining({ path: module, specifier: "./base.module.css", kind: "css-composes", target: baseModule }),
      expect.objectContaining({ path: script, specifier: "./shared/ui/styles/globals.css", target: globals }),
      expect.objectContaining({ path: html, specifier: "/src/shared/ui/styles/globals.css", target: globals }),
    ]));
    expect(plan.boundaries.every((boundary) => boundary.path === plan.scope.path || boundary.path.startsWith(`${plan.scope.path}/`))).toBe(true);
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    for (const [file, bytes] of before) expect(fs.readFileSync(path.join(root, file)).equals(bytes), file).toBe(true);
  });

  it("invalidates freshness when an incoming importer is edited or added", () => {
    const root = createRoot();
    write(root, "client/src/shared/ui/styles/globals.css", ":root { color-scheme: light; }\n");
    const importer = "client/src/main.tsx";
    write(root, importer, 'import "./shared/ui/styles/globals.css";\n');
    const plan = planStyles(root);
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);

    write(root, importer, "export {};\n");
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(false);

    const next = planStyles(root);
    write(root, "client/index.html", '<link rel="stylesheet" href="/src/shared/ui/styles/globals.css">\n');
    expect(validateRepositoryChangePlan({ root, plan: next }).valid).toBe(false);
  });

  it("observes existing stylesheets and importers outside the target scope", () => {
    const root = createRoot();
    const stylesheet = "client/src/app.css";
    const importer = "client/src/main.tsx";
    const moduleStylesheet = "client/src/features/orders/ui.module.css";
    write(root, stylesheet, ".app { color: navy; }\n");
    write(root, importer, 'import "./app.css";\n');
    write(root, moduleStylesheet, '.button { composes: app from "../../app.css"; }\n');
    const beforeStylesheet = fs.readFileSync(path.join(root, stylesheet));
    const beforeImporter = fs.readFileSync(path.join(root, importer));

    const plan = planStyles(root);
    const paths = new Set(plan.preconditions.map((entry) => entry.path));
    expect(paths.has(stylesheet)).toBe(true);
    expect(paths.has(importer)).toBe(true);
    expect(paths.has(moduleStylesheet)).toBe(true);
    expect(plan.impact.imports).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: importer, specifier: "./app.css", target: stylesheet }),
      expect.objectContaining({ path: moduleStylesheet, specifier: "../../app.css", target: stylesheet, kind: "css-composes" }),
    ]));
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    expect(fs.readFileSync(path.join(root, stylesheet)).equals(beforeStylesheet)).toBe(true);
    expect(fs.readFileSync(path.join(root, importer)).equals(beforeImporter)).toBe(true);

    write(root, stylesheet, ".app { color: rebeccapurple; }\n");
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(false);

    const freshPlan = planStyles(root);
    const newImporter = "client/src/bootstrap.ts";
    write(root, newImporter, 'import "./app.css";\n');
    expect(validateRepositoryChangePlan({ root, plan: freshPlan }).valid).toBe(false);
  });

  it("does not follow a symlinked stylesheet under the configured scope", () => {
    const root = createRoot();
    const outside = write(root, "external/secret.css", ":root { --secret: observed; }\n");
    const styles = path.join(root, "client/src/shared/ui/styles");
    fs.mkdirSync(styles, { recursive: true });
    fs.symlinkSync(outside, path.join(styles, "linked.css"));

    expect(() => planStyles(root)).toThrow(/symbolic link/);
    expect(fs.readFileSync(outside, "utf8")).toBe(":root { --secret: observed; }\n");
  });
});
