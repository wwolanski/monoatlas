/*
 * @scenario-id monoatlas-analyzer-providers-ui-styles
 * @targets package:analyzer
 * @scenario evaluates opt-in style integrity and DOM contracts with owner-scoped evidence
 * @flow Create production style fixtures → run the native style adapter → inspect diagnostics, controls, and observations.
 * @expect Recognized violations and informational observations retain their owner, evidence, and uncertainty.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, expect, it } from "vitest";

import { checkUiStyles } from "#src/features/analysis/infrastructure/checks/ui-styles.js";
import type { UiStyleApplication } from "#src/features/analysis/infrastructure/checks/ui-styles.types.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
it("evaluates independent style facts and preserves uncertain dynamic reads", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ui-styles-")); roots.push(root);
  const files = ["src/a.module.css", "src/b.module.css", "src/view.tsx"];
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, files[0]), ".left { min-height: 26px; color: var(--missing); }\n");
  fs.writeFileSync(path.join(root, files[1]), ".right { min-height: 44px; }\n");
  fs.writeFileSync(path.join(root, files[2]), 'import a from "./a.module.css"; import b from "./b.module.css"; const x = <button className={`${a.left} ${b.right}`} />; a.missing; a[key];');
  const scope = { owner: "application:web", paths: ["src"] };
  const applications: UiStyleApplication[] = ["STYLE-007", "STYLE-008", "STYLE-017"].map((ruleId) => ({ id: ruleId, ruleId, scope }));
  const result = checkUiStyles({ root, files, applications, contracts: [], resolveTarget: (file, specifier) => path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)) });
  expect(result.diagnostics.map((item) => item.ruleId).sort()).toEqual(["STYLE-007", "STYLE-008", "STYLE-017"]);
  expect(result.diagnostics.find((item) => item.ruleId === "STYLE-017")?.severity).toBe("warning");
  expect(result.evidence.find((item) => item.ruleId === "STYLE-007")?.coverage).toBe("unknown");
  expect(result.evidence.find((item) => item.ruleId === "STYLE-008")?.coverage).toBe("observed");
  const unsupported = checkUiStyles({ root, files, applications, contracts: [], moduleProfiles: {},
    resolveTarget: (file, specifier) => path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)) });
  expect(unsupported.diagnostics.some((entry) => entry.ruleId === "STYLE-007" || entry.ruleId === "STYLE-017")).toBe(false);
  expect(unsupported.evidence.find((entry) => entry.ruleId === "STYLE-007")?.unknown.some((reason) => reason.includes("export profile"))).toBe(true);
});

it("enforces six contract operations independently and honors a path exception", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ui-contracts-")); roots.push(root);
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src/view.css"), '[data-thing] { color: var(--token); --token: red; container-name: catalog; } @container catalog (width > 1px) {}');
  fs.writeFileSync(path.join(root, "src/view.tsx"), 'const x = <div data-thing="x" />;');
  const scope = { owner: "application:web", paths: ["src"] };
  const applications: UiStyleApplication[] = ["STYLE-010", "STYLE-011", "STYLE-012", "STYLE-013", "STYLE-014", "STYLE-015"].map((ruleId) => ({ id: ruleId, ruleId, scope }));
  const contracts = ([['attribute', 'data-thing'], ['custom-property', '--token'], ['container', 'catalog']] as const).map(([kind, name]) => ({ owner: 'package:other', kind, name, paths: ['other'], affects: [scope], consumers: [], writers: [] }));
  const input = { root, files: ["src/view.css", "src/view.tsx"], applications, contracts, resolveTarget: () => null };
  const result = checkUiStyles(input);
  expect(result.diagnostics.map((item) => item.ruleId).sort()).toEqual(["STYLE-010", "STYLE-011", "STYLE-012", "STYLE-013", "STYLE-014", "STYLE-015"]);
  const allowed = checkUiStyles({ ...input, contracts: contracts.map((contract) => ({ ...contract, consumers: [scope], writers: [scope] })) });
  expect(allowed.diagnostics).toHaveLength(0);
  const excepted = checkUiStyles({ ...input, applications: applications.map((application) => application.ruleId === "STYLE-010"
    ? { ...application, rules: { "STYLE-010": { exceptions: ["src/view.css"] } } } : application) });
  expect(excepted.diagnostics.some((entry) => entry.ruleId === "STYLE-010")).toBe(false);
  expect(excepted.diagnostics.some((entry) => entry.ruleId === "STYLE-011")).toBe(true);
});

it("reports importer counts and repeated declarations as informational observations", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ui-audit-")); roots.push(root);
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src/a.css"), ".a { color: red } .a { color: red }");
  fs.writeFileSync(path.join(root, "src/view.ts"), 'import "./a.css";');
  const result = checkUiStyles({ root, files: ["src/a.css", "src/view.ts"], applications: [], contracts: [],
    auditScopes: [{ owner: "application:web", paths: ["src"] }],
    resolveTarget: (file, specifier) => path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)) });
  expect(result.diagnostics).toHaveLength(0);
  expect(result.styles.find((entry) => entry.kind === "stylesheet-importers")).toMatchObject({ importers: ["src/view.ts"], importEdges: 1 });
  expect(result.styles.find((entry) => entry.kind === "repeated-declaration")).toMatchObject({ selector: ".a", property: "color", value: "red", firstLine: 1 });
});

it("reports a related cross-owner contract candidate without denying an undeclared attribute", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ui-contract-candidate-")); roots.push(root);
  fs.mkdirSync(path.join(root, "library"));
  fs.mkdirSync(path.join(root, "web"));
  fs.writeFileSync(path.join(root, "library/view.tsx"), 'const view = <section data-group="toolbar" />;');
  fs.writeFileSync(path.join(root, "web/view.css"), '[data-group] { display: grid; }');
  const producer = { owner: "package:library", paths: ["library"] };
  const reader = { owner: "application:web", paths: ["web"] };
  const input = { root, files: ["library/view.tsx", "web/view.css"],
    applications: [{ id: "read", ruleId: "STYLE-010", scope: reader }], contracts: [],
    ownerScopes: [producer, reader], auditScopes: [reader], resolveTarget: () => null,
    ownerRelationships: [{ from: reader.owner, to: producer.owner }] };
  const result = checkUiStyles(input);
  expect(result.diagnostics).toEqual([]);
  expect(result.styles).toContainEqual(expect.objectContaining({ kind: "contract-candidate", name: "data-group",
    contractKind: "attribute", coverage: "unknown", occurrences: expect.arrayContaining([
      expect.objectContaining({ owner: producer.owner, operation: "write" }),
      expect.objectContaining({ owner: reader.owner, operation: "read" }),
    ]) }));
  expect(checkUiStyles({ ...input, ownerRelationships: [] }).styles.some(({ kind }) => kind === "contract-candidate")).toBe(false);
});

it("warns only for private module exports with a complete importer graph", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ui-unused-")); roots.push(root);
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src/a.module.css"), ".used { color: red } .unused { color: blue }");
  fs.writeFileSync(path.join(root, "src/view.ts"), 'import a from "./a.module.css"; a.used;');
  const files = ["src/a.module.css", "src/view.ts"];
  const scope = { owner: "application:web", paths: ["src"] };
  const application = { id: "unused", ruleId: "STYLE-016", scope };
  const input = { root, files, applications: [application], contracts: [],
    resolveTarget: (file: string, specifier: string) => path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)) };
  const result = checkUiStyles(input);
  expect(result.diagnostics).toHaveLength(1);
  expect(result.diagnostics[0]).toMatchObject({ ruleId: "STYLE-016", severity: "warning" });
  expect(checkUiStyles({ ...input, publicStyles: ["src/a.module.css"] }).diagnostics).toHaveLength(0);
  expect(checkUiStyles({ ...input, applications: [{ ...application, unknown: ["External consumers are not observed"] }] }).diagnostics).toHaveLength(0);
});

it("does not infer a supply from removal, and follows imported stylesheet sources", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ui-supply-")); roots.push(root);
  fs.mkdirSync(path.join(root, "src")); fs.mkdirSync(path.join(root, "shared"));
  fs.writeFileSync(path.join(root, "src/view.css"), '@import "../shared/theme.css"; .x { color: var(--color); width: var(--removed); }');
  fs.writeFileSync(path.join(root, "shared/theme.css"), ':root { --color: red; }');
  fs.writeFileSync(path.join(root, "src/view.ts"), 'document.documentElement.style.removeProperty("--removed");');
  const result = checkUiStyles({ root, files: ["src/view.css", "src/view.ts", "shared/theme.css"], contracts: [],
    applications: [{ id: "supply", ruleId: "STYLE-008", scope: { owner: "application:web", paths: ["src"] } }],
    resolveTarget: (file, specifier) => path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)) });
  expect(result.diagnostics).toHaveLength(1);
  expect(result.diagnostics[0].message).toContain("--removed");
});

it("limits dynamic importer uncertainty to its target module", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ui-dynamic-")); roots.push(root);
  fs.mkdirSync(path.join(root, "src")); fs.mkdirSync(path.join(root, "other"));
  fs.writeFileSync(path.join(root, "src/a.module.css"), ".unused { color: red }");
  fs.writeFileSync(path.join(root, "other/b.module.css"), ".unused { color: blue }");
  fs.writeFileSync(path.join(root, "other/view.ts"), 'import b from "./b.module.css"; b[key];');
  const result = checkUiStyles({ root, files: ["src/a.module.css", "other/b.module.css", "other/view.ts"], contracts: [],
    applications: [{ id: "unused", ruleId: "STYLE-016", scope: { owner: "application:web", paths: ["src"] } }],
    resolveTarget: (file, specifier) => path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)) });
  expect(result.diagnostics).toHaveLength(1);
  expect(result.evidence[0].coverage).toBe("observed");
});

it("honors excluded nested paths in contract grants", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ui-exclusions-")); roots.push(root);
  fs.mkdirSync(path.join(root, "src/nested"), { recursive: true });
  fs.writeFileSync(path.join(root, "src/nested/view.css"), "[data-control] { color: red }");
  const scope = { owner: "application-feature:web:nested", paths: ["src/nested"] };
  const contract = { owner: "package:lib", kind: "attribute" as const, name: "data-control", paths: ["lib"],
    affects: [scope], consumers: [{ ...scope, excludedPaths: ["src/nested"] }], writers: [] };
  const result = checkUiStyles({ root, files: ["src/nested/view.css"], contracts: [contract],
    applications: [{ id: "read", ruleId: "STYLE-010", scope }], resolveTarget: () => null });
  expect(result.diagnostics.map((entry) => entry.ruleId)).toEqual(["STYLE-010"]);
});

it("retains warnings for other modules beside a dynamic read in the same owner", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ui-dynamic-owner-")); roots.push(root);
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src/a.module.css"), ".unusedA { color: red }");
  fs.writeFileSync(path.join(root, "src/b.module.css"), ".unusedB { color: blue }");
  fs.writeFileSync(path.join(root, "src/view.ts"), 'import b from "./b.module.css"; b[key];');
  const result = checkUiStyles({ root, files: ["src/a.module.css", "src/b.module.css", "src/view.ts"], contracts: [],
    applications: [{ id: "unused", ruleId: "STYLE-016", scope: { owner: "application:web", paths: ["src"] } }],
    resolveTarget: (file, specifier) => path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)) });
  expect(result.diagnostics.map((entry) => entry.location?.file)).toEqual(["src/a.module.css"]);
  expect(result.evidence[0].coverage).toBe("unknown");
});

it("honors the independent warning control and a nested var fallback", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ui-controls-")); roots.push(root);
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src/a.module.css"), ".unused { color: var(--outer, var(--inner,)); }");
  const scope = { owner: "application:web", paths: ["src"] };
  const input = { root, files: ["src/a.module.css"], contracts: [], resolveTarget: () => null };
  const result = checkUiStyles({ ...input, applications: [
    { id: "unused", ruleId: "STYLE-016", scope, rules: { "STYLE-016": { severity: "error" } } },
    { id: "supply", ruleId: "STYLE-008", scope },
  ] });
  expect(result.diagnostics).toHaveLength(1);
  expect(result.diagnostics[0]).toMatchObject({ ruleId: "STYLE-016", severity: "error" });
  const disabled = checkUiStyles({ ...input, applications: [{ id: "unused", ruleId: "STYLE-016", scope, rules: { "STYLE-016": false } }] });
  expect(disabled.diagnostics).toHaveLength(0);
});

it("does not confuse DOM property reads or unrelated APIs with token supplies and contracts", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ui-dom-receivers-")); roots.push(root);
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src/view.ts"), 'declare const style: CSSStyleDeclaration; style.getPropertyValue("--x"); service.getAttribute("data-secret");');
  const scope = { owner: "application:web", paths: ["src"] };
  const result = checkUiStyles({ root, files: ["src/view.ts"], applications: [
    { id: "supply", ruleId: "STYLE-008", scope }, { id: "attribute", ruleId: "STYLE-010", scope },
  ], contracts: [{ owner: "package:lib", kind: "attribute", name: "data-secret", paths: ["lib"], affects: [scope], consumers: [], writers: [] }], resolveTarget: () => null });
  expect(result.diagnostics).toHaveLength(0);
  expect(result.evidence.find((entry) => entry.ruleId === "STYLE-010")?.coverage).toBe("unknown");
  expect(result.evidence.find((entry) => entry.ruleId === "STYLE-008")?.coverage).toBe("observed");
});

it("uses the declared Vite CSS Module export convention and retains uncertainty for unsupported names", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ui-conventions-")); roots.push(root);
  fs.mkdirSync(path.join(root, "src"));
  const css = "src/a.module.css"; const source = "src/view.ts";
  fs.writeFileSync(path.join(root, css), ".foo-bar {} .foo_bar {} .FOOBar {} .FooBar {} .dash-_name {}");
  fs.writeFileSync(path.join(root, source), 'import s from "./a.module.css"; s.fooBar; s.dashName;');
  const scope = { owner: "application:web", paths: ["src"] };
  const input = { root, files: [css, source], contracts: [],
    resolveTarget: (file: string, specifier: string) => path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)) };
  const check = (convention: string) => checkUiStyles({ ...input, applications: [{ id: "exports", ruleId: "STYLE-007", scope, convention }] });
  expect(check("camel-case-only").diagnostics).toHaveLength(0);
  expect(check("dashes-only").diagnostics.map((entry) => entry.message)).toEqual([expect.stringContaining("dashName")]);
  fs.writeFileSync(path.join(root, source), 'import s from "./a.module.css"; s.FOOBar; s.FooBar; s.foo_bar; s.dash_name;');
  expect(check("dashes-only").diagnostics).toHaveLength(0);
  fs.writeFileSync(path.join(root, css), ".café {} .present {}");
  fs.writeFileSync(path.join(root, source), 'import s from "./a.module.css"; s.missing;');
  const unknown = check("camel-case-only");
  expect(unknown.diagnostics).toHaveLength(0);
  expect(unknown.evidence[0].coverage).toBe("unknown");
  expect(unknown.evidence[0].unknown).toEqual(expect.arrayContaining([expect.stringContaining("non-ASCII")]));
  expect(check("as-is").diagnostics).toHaveLength(1);
});

it("excludes nested sibling owners from a declared stylesheet provider", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ui-source-scopes-")); roots.push(root);
  fs.mkdirSync(path.join(root, "client")); fs.mkdirSync(path.join(root, "provider/nested"), { recursive: true });
  fs.writeFileSync(path.join(root, "client/view.css"), ".x { color: var(--sibling); }");
  fs.writeFileSync(path.join(root, "provider/theme.css"), ":root { --other: red; }");
  fs.writeFileSync(path.join(root, "provider/nested/theme.css"), ":root { --sibling: red; }");
  const result = checkUiStyles({ root, files: ["client/view.css", "provider/theme.css", "provider/nested/theme.css"], contracts: [],
    applications: [{ id: "supply", ruleId: "STYLE-008", scope: { owner: "application:web", paths: ["client"] },
      styleSourceScopes: [{ owner: "package:provider", paths: ["provider"], excludedPaths: ["provider/nested"] }] }],
    resolveTarget: () => null });
  expect(result.diagnostics).toHaveLength(1);
  expect(result.diagnostics[0].message).toContain("--sibling");
  expect(result.evidence[0].coverage).toBe("observed");
});
