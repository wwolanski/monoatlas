/*
 * @scenario-id monoatlas-analyzer-style-integrity-facts
 * @targets package:analyzer
 * @scenario observes style contracts and module bindings without executing consumer code
 * @flow Parse CSS and TSX → compare statically recognized facts and uncertainty.
 * @expect Static facts retain locations, resolved targets, and dynamic limitations.
 */
import { describe, expect, it } from "vitest";

import { parseStyleIntegrityFacts } from "#src/features/repository/composition/operations/styles.js";

const resolve = (specifier: string) => specifier.startsWith("./") ? `src/${specifier.slice(2)}` : null;

describe("style integrity observations", () => {
  it("rejects an empty source path at the application boundary", () => {
    expect(() => parseStyleIntegrityFacts(".root {}", "")).toThrow(/non-empty path/);
  });

  it("observes CSS contracts, exports, composition and comparable declarations", () => {
    const facts = parseStyleIntegrityFacts(`@property --base { syntax: '<length>'; inherits: true; initial-value: 0px; }
@container card (width > 1px) { .root { min-height: var(--height, var(--base)); } }
.root:has([data-state]) { --height: 2px; container: card / inline-size; }
:export { tone: red; }
.other { composes: base from './base.module.css'; }
`, "card.module.css", resolve);
    expect(facts.moduleExports.map((fact) => fact.name)).toEqual(expect.arrayContaining(["root", "other", "tone"]));
    expect(facts.moduleReads).toEqual(expect.arrayContaining([expect.objectContaining({ key: "base", target: "src/base.module.css" })]));
    expect(facts.customProperties).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "--height", operation: "read", fallback: true }),
      expect.objectContaining({ name: "--base", operation: "read", fallback: false }),
      expect.objectContaining({ name: "--base", operation: "write" }),
    ]));
    expect(facts.domContracts).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "attribute", name: "data-state", operation: "read" }),
      expect.objectContaining({ kind: "container", name: "card", operation: "read" }),
      expect.objectContaining({ kind: "container", name: "card", operation: "write" }),
    ]));
    expect(facts.declarations).toEqual([expect.objectContaining({ className: "root", property: "min-height", conditions: ["@container card (width > 1px)"] })]);
  });

  it("observes resolved module reads and only statically composed native elements", () => {
    const facts = parseStyleIntegrityFacts(`import left from './left.module.css';
import right from './right.module.css';
const { root: alias } = left;
const local = left; const localRead = local.root;
const dynamic = left[key];
const view = <button data-state="on" className={\`${'${left.root} ${right.root}'}\`} style={{ '--space': 'var(--gap)' }} />;
const uncertain = <button className={condition ? left.root : right.root} />;
declare const node: HTMLElement; node.dataset.state = 'ready'; node.getAttribute('data-state');
`, "src/view.tsx", resolve);
    expect(facts.moduleReads).toEqual(expect.arrayContaining([
      expect.objectContaining({ binding: "left", key: "root", target: "src/left.module.css" }),
      expect.objectContaining({ binding: "left", key: null }),
      expect.objectContaining({ binding: "local", key: "root", target: "src/left.module.css" }),
    ]));
    expect(facts.classGroups).toHaveLength(1);
    expect(facts.classGroups[0].classes).toEqual([expect.objectContaining({ key: "root", target: "src/left.module.css" }), expect.objectContaining({ key: "root", target: "src/right.module.css" })]);
    expect(facts.unknown).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "module-read" })]));
    expect(facts.domContracts).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "attribute", name: "data-state", operation: "read" }),
      expect.objectContaining({ kind: "attribute", name: "data-state", operation: "write" }),
      expect.objectContaining({ kind: "custom-property", name: "--space", operation: "write" }),
    ]));
  });
  it("retains uncertainty instead of inventing supplies or exports", () => {
    const css = parseStyleIntegrityFacts(`@import './missing.css'; @property --bad { syntax: '<length>'; inherits: true; initial-value: 2em; } :global(.external) { color: red; }`, "x.module.css");
    expect(css.customProperties.some((fact) => fact.name === "--bad" && fact.operation === "write")).toBe(false);
    expect(css.unknown.map((fact) => fact.kind)).toEqual(expect.arrayContaining(["stylesheet-import", "custom-property", "module-exports"]));
    expect(parseStyleIntegrityFacts("$x: red;", "x.module.scss").unknown).toEqual([expect.objectContaining({ kind: "stylesheet-profile" })]);
    const source = parseStyleIntegrityFacts("import styles from './x.module.css'; function f(styles: unknown) { return styles; } const x = styles.root;", "x.ts", resolve);
    expect(source.moduleReads).toEqual([]);
    expect(source.unknown).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "module-read" })]));
  });

  it("captures graph edges, public-link sources and exact repeated declarations", () => {
    const css = parseStyleIntegrityFacts(`@import './base.css'; .a { color: red } .a { color: red; color: blue } @media screen { .a { color: red } } .b { composes: a; composes: c from './other.module.css' }`, "src/x.module.css", resolve);
    expect(css.imports).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "css-import", target: "src/base.css" }),
      expect.objectContaining({ kind: "css-composes", target: "src/other.module.css" }),
    ]));
    expect(css.moduleReads).toEqual(expect.arrayContaining([expect.objectContaining({ binding: "composes", key: "a", target: "src/x.module.css" })]));
    expect(css.duplicateDeclarations).toEqual([expect.objectContaining({ selector: ".a", property: "color", value: "red" })]);
    const html = parseStyleIntegrityFacts(`<link rel="stylesheet" href="./base.css">`, "src/index.html", resolve);
    expect(html.imports).toEqual([expect.objectContaining({ kind: "html-link", target: "src/base.css" })]);
    const tsx = parseStyleIntegrityFacts(`import './base.css'; export { default } from './other.module.css'; import('./x.module.css'); import(name);`, "src/x.tsx", resolve);
    expect(tsx.imports.map((edge) => edge.kind)).toEqual(["static-import", "reexport", "dynamic-import"]);
    expect(tsx.unknown).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "stylesheet-import" })]));
  });

});
