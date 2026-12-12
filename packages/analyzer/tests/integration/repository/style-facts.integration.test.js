/*
 * @scenario-id monoatlas-analyzer-repository-style-facts
 * @targets package:analyzer
 * @scenario finds CSS imports, composes sources, selectors and global effects with locations
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: finds CSS imports, composes sources, selectors and global effects with locations
 */

import { describe, expect, it } from "vitest";

import { parseStyleFacts, parseStyleHtmlImports, parseStyleScriptImports } from "#src/features/repository/infrastructure/adapters/out/style-facts.js";

describe("CSS style fact parsing", () => {
  it("finds CSS imports, composes sources, selectors and global effects with locations", () => {
    const facts = parseStyleFacts(`@import url("./reset.css");
@import './theme.css' layer(theme);
.root { composes: base from "./base.module.css"; }
@font-face { font-family: Example; }
@property --size { syntax: "<length>"; }
@counter-style thumbs { system: cyclic; }
@page { margin: 0; }
@font-feature-values Example { @styleset { nice: 1; } }
@font-palette-values --brand { font-family: Example; }
@view-transition { navigation: auto; }
@layer reset, base;
@layer base { .local { color: red; } }
@keyframes pulse { from { opacity: 0; } to { opacity: 1; } }
@keyframes :global(external) { from { opacity: 0; } to { opacity: 1; } }
`, "card.module.css");

    expect(facts.imports).toEqual([
      { specifier: "./reset.css", kind: "css-import", line: 1, column: 1 },
      { specifier: "./theme.css", kind: "css-import", line: 2, column: 1 },
      { specifier: "./base.module.css", kind: "css-composes", line: 3, column: 9 },
    ]);
    expect(facts.selectors).toEqual([
      { selector: ".root", line: 3, column: 1, localAnchor: true, globalEscape: false },
      { selector: ".local", line: 12, column: 15, localAnchor: true, globalEscape: false },
    ]);
    expect(facts.globalEffects.map(({ kind }) => kind)).toEqual([
      "layer-order", "font-face", "property", "counter-style", "page", "font-feature-values", "font-palette-values",
      "view-transition", "layer-order", "layer-order", "keyframes",
    ]);
  });

  it("requires every selector-list branch to have its own local anchor and inherits nested anchors", () => {
    const facts = parseStyleFacts(`.root { & button, & .label { color: red; } }
.label, body { color: red; }
:is(.label, body) { color: red; }
.root:is(.a, .b), :where(.a, .b) { color: red; }
:not(.label), :has(.label) { color: red; }
:local(.appShell), :local(.a, .b), :local(body), :local .plain { color: red; }
.label :global(body) { color: red; }
`, "card.module.css");
    expect(facts.selectors).toEqual([
      { selector: ".root", line: 1, column: 1, localAnchor: true, globalEscape: false },
      { selector: "& button", line: 1, column: 9, localAnchor: true, globalEscape: false },
      { selector: "& .label", line: 1, column: 9, localAnchor: true, globalEscape: false },
      { selector: ".label", line: 2, column: 1, localAnchor: true, globalEscape: false },
      { selector: "body", line: 2, column: 1, localAnchor: false, globalEscape: false },
      { selector: ":is(.label, body)", line: 3, column: 1, localAnchor: false, globalEscape: false },
      { selector: ".root:is(.a, .b)", line: 4, column: 1, localAnchor: true, globalEscape: false },
      { selector: ":where(.a, .b)", line: 4, column: 1, localAnchor: true, globalEscape: false },
      { selector: ":not(.label)", line: 5, column: 1, localAnchor: false, globalEscape: false },
      { selector: ":has(.label)", line: 5, column: 1, localAnchor: false, globalEscape: false },
      { selector: ":local(.appShell)", line: 6, column: 1, localAnchor: true, globalEscape: false },
      { selector: ":local(.a, .b)", line: 6, column: 1, localAnchor: true, globalEscape: false },
      { selector: ":local(body)", line: 6, column: 1, localAnchor: false, globalEscape: false },
      { selector: ":local .plain", line: 6, column: 1, localAnchor: true, globalEscape: false },
      { selector: ".label :global(body)", line: 7, column: 1, localAnchor: true, globalEscape: true },
    ]);
  });

  it("ignores keyframe step selectors", () => {
    const facts = parseStyleFacts("from { color: red } @keyframes x { from { opacity: 0 } 50% { opacity: .5 } to { opacity: 1 } }", "x.css");
    expect(facts.selectors).toEqual([
      { selector: "from", line: 1, column: 1, localAnchor: false, globalEscape: false },
    ]);
    expect(facts.globalEffects).toEqual([]);
  });

  it("decodes escaped import values and rejects unsupported import syntax", () => {
    const facts = parseStyleFacts(String.raw`@import url(foo\2e css);
.card { composes: c from './foo\ bar.css'; }`, "x.css");
    expect(facts.imports.map(({ specifier }) => specifier)).toEqual(["foo.css", "./foo bar.css"]);
    expect(() => parseStyleFacts("@import var(--sheet);", "x.css")).toThrow(/could not recognize CSS @import address/);
  });

  it("rejects escaped at-rule names and pseudo names instead of claiming complete facts", () => {
    expect(() => parseStyleFacts(String.raw`@i\6d port "../private.css";`, "x.css"))
      .toThrow(/escaped at-rule names are not supported/);
    expect(() => parseStyleFacts(String.raw`.root :\67 lobal(body) { color: red; }`, "x.module.css"))
      .toThrow(/escaped pseudo-selector names are not supported/);
  });

  it("recognizes layer effects introduced by CSS @import modifiers", () => {
    const facts = parseStyleFacts(`@import './peer.module.css' layer(components);
@import './supported.css' supports(display: grid) screen;`, "x.module.css");
    expect(facts.imports.map(({ specifier }) => specifier)).toEqual(["./peer.module.css", "./supported.css"]);
    expect(facts.globalEffects).toEqual([{ kind: "layer-order", name: "components", line: 1, column: 1 }]);
  });
});

describe("script stylesheet import facts", () => {
  it("recognizes static, re-exported, dynamic and require stylesheet references", () => {
    const facts = parseStyleScriptImports(`
import "./global.css";
export { x } from './x.module.css';
const lazy = import("./lazy.css");
require('./legacy.css');
// import "./comment.css"
const text = "import('./string.css')";
`, "entry.ts");
    expect(facts.imports.map(({ specifier, kind }) => [specifier, kind])).toEqual([
      ["./global.css", "static-import"],
      ["./x.module.css", "reexport"],
      ["./lazy.css", "dynamic-import"],
      ["./legacy.css", "require"],
    ]);
    expect(facts.unrecognized).toEqual([]);
  });

  it("exposes computed dynamic imports as unrecognized syntax", () => {
    expect(parseStyleScriptImports("import(stylesheet);", "entry.ts").unrecognized)
      .toEqual([{ kind: "dynamic-import", line: 1, column: 1 }]);
  });

  it("skips type-only imports and re-exports and rejects malformed source", () => {
    const facts = parseStyleScriptImports(`import type { Styles } from "./types.css";\nexport type { Styles } from "./types.css";\nimport "./base.css";`, "entry.ts");
    expect(facts.imports.map(({ specifier }) => specifier)).toEqual(["./base.css"]);
    expect(() => parseStyleScriptImports("import(", "entry.ts")).toThrow(SyntaxError);
  });

  it("skips erased named type imports and marks potentially shadowed require calls unknown", () => {
    const facts = parseStyleScriptImports(`import { type Styles } from "./types.css";
export { type Styles } from "./types.css";
import { type Styles, value } from "./runtime.css";
function load(require: (id: string) => unknown) { require("./not-a-css-import.css"); }`, "entry.ts");
    expect(facts.imports.map(({ specifier }) => specifier)).toEqual(["./runtime.css"]);
    expect(facts.unrecognized.map(({ kind }) => kind)).toEqual(["require-shadowing-possible"]);
  });
});

describe("HTML stylesheet import facts", () => {
  it("recognizes stylesheet links in either attribute order and reports inline style blocks", () => {
    const facts = parseStyleHtmlImports(`<!doctype html>
<html><head>
  <link href="/assets/base.css?v=1&amp;theme=dark" rel="preload stylesheet" as="style">
  <link rel='stylesheet' href='./local.css'>
  <style>body { color: red }</style>
  <!-- <link rel="stylesheet" href="./comment.css"> -->
</head></html>`, "index.html");
    expect(facts.imports).toEqual([
      { specifier: "/assets/base.css?v=1&theme=dark", kind: "html-link", line: 3, column: 3 },
      { specifier: "./local.css", kind: "html-link", line: 4, column: 3 },
    ]);
    expect(facts.unrecognized).toEqual([{ kind: "html-inline-style", line: 5, column: 3 }]);
  });
});
