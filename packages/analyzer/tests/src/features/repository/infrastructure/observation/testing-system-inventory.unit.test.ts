/*
 * @scenario-id testing-system-scenario-header-parser
 * @targets package:analyzer#responsibility:src/features/repository/infrastructure/observation
 * @scenario The parser reports independently testable scenario-header facts across supported source profiles.
 * @flow Header source enters lexical extraction and grammar validation before its declared fields are returned.
 * @expect Positive and negative fixtures distinguish valid metadata, malformed syntax, placeholders, and legal preambles.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { collectTestingInventory } from "#src/features/repository/composition/operations/typescript-observations.js";
import { parseScenarioHeader } from "#src/features/repository/infrastructure/observation/testing-system-scenario.js";

describe("scenario header parser", () => {
  it("distinguishes interpolated sample files from real comments after and inside templates", () => {
    const file = "discovery.integration.test.mjs";
    const header = "/* @scenario-id actual */";
    const prefix = header + '\nconst first = `path ${name}`;\n';
    const lines = ["/*", " * @scenario-id ${file}", " * @targets repository", " */"];
    const ids = (source: string) => parseScenarioHeader(source, { file }).blocks.map((block) => block.fields["scenario-id"]);
    const template = 'const sample = file => `' + lines.join("\n") + '`;';
    expect(ids(prefix + template)).toEqual(["actual"]);
    expect(ids(prefix + 'const sample = ' + JSON.stringify(lines) + '.join("\\n");')).toEqual(["actual"]);
    expect(ids(template)).toEqual([]);
    expect(ids(header + "\n" + template + "\n/* @scenario-id second */")).toEqual(["actual", "second"]);
    expect(ids(prefix + 'const nested = `hi ${`${/* @scenario-id inner */ name}`}!`;')).toEqual(["actual", "inner"]);
  });

  it.each([["sample.tsx", ts.ScriptKind.TSX], ["sample.TSX", ts.ScriptKind.TS]])(
    "keeps JSX text opaque when reusing a source AST for %s", (file, kind) => {
      const source = '/* @scenario-id actual-header */\nconst view = <div>/* @scenario-id hidden */</div>;';
      const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
      const parsed = parseScenarioHeader(source, { file, sourceFile });
      expect(parsed.blocks.map((block) => block.fields["scenario-id"])).toEqual(["actual-header"]);
      expect(parsed.issues).toEqual([]);
    });

  it("compares scenario IDs only across active test files, not compiled header copies", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-scenario-inventory-"));
    const cacheDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-scenario-facts-"));
    const write = (file: string, source: string) => {
      const target = path.join(root, ...file.split("/"));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, source);
    };
    const testSource = (label: string) => [
      "/*", " * @scenario-id notes-api-contract", " * @targets application:shop",
      " * @scenario A note can be created and read back.", " * @flow The API stores and returns the note.",
      " * @expect The created note is returned.", " */", 'import { test } from "vitest";',
      `test(${JSON.stringify(label)}, () => {});`,
    ].join("\n");
    const first = "apps/shop/tests/integration/a.integration.test.ts";
    const second = "apps/shop/tests/integration/b.integration.test.ts";
    const compiled = "apps/shop/dist/tests/integration/a.integration.test.js";
    const owners = [{ owner: "application:shop", root: "apps/shop", sourceRoots: ["src"], testRoot: "tests" }];
    try {
      write(first, testSource("active source test"));
      write(compiled, testSource("compiled copy"));
      const withPayload = collectTestingInventory({ root, owners, cacheDirectory });
      expect(withPayload.issues.filter(({ code }) => code === "duplicate-scenario-id")).toEqual([]);
      expect(withPayload.files.find(({ path: file }) => file === first)!.scenario!.facts.declared!.scenarioIdUnique).toBe(true);
      expect(withPayload.files.find(({ path: file }) => file === compiled)).toMatchObject({ role: "generated", executable: false });
      expect(withPayload.files.find(({ path: file }) => file === compiled)!.scenario!.facts.declared!.scenarioIdUnique).toBeNull();

      write(second, testSource("second active test"));
      const withDuplicate = collectTestingInventory({ root, owners, cacheDirectory });
      expect(withDuplicate.syntaxCache).toMatchObject({ kind: "test-syntax", hits: 2, misses: 1 });
      expect(withDuplicate.files.filter(({ path: file }) => [first, second].includes(file))
        .map(({ scenario }) => scenario!.facts.declared!.scenarioIdUnique)).toEqual([false, false]);
      expect(withDuplicate.issues.filter(({ code }) => code === "duplicate-scenario-id"))
        .toEqual([{ code: "duplicate-scenario-id", path: second, id: "notes-api-contract", first }]);
      fs.rmSync(path.join(root, second));
      expect(collectTestingInventory({ root, owners, cacheDirectory })).toEqual(withPayload);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
      fs.rmSync(cacheDirectory, { recursive: true, force: true });
    }
  });

  it("reads an initial metadata block and keeps targets separate from prose", () => {
    const source = `#!/usr/bin/env node\n/* @license Example */\n/*\n * @scenario-id cart-saved\n * @targets application:shop#unit:cart#responsibility:src/cart\n * @scenario Customer saves a cart.\n * @flow Cart → API → storage.\n * @expect The saved cart remains visible.\n * @covers CART-SAVE-001\n */\nimport { test } from "vitest";\ntest("save", () => {});`;
    const parsed = parseScenarioHeader(source, { file: "tests/integration/cart.integration.test.ts" });
    expect(parsed.blocks).toHaveLength(1);
    expect(parsed.facts.positionValid).toBe(true);
    expect(parsed.facts.syntaxValid).toBe(true);
    expect(parsed.facts.declared).toMatchObject({ scenarioId: true, targets: true, scenario: true, flow: true, expectation: true });
    expect(parsed.facts.targetRefs).toEqual([{ raw: "application:shop#unit:cart#responsibility:src/cart", owner: "application:shop", unit: "cart", responsibility: "src/cart" }]);
    expect(parsed.facts.requirementRefs).toEqual(["CART-SAVE-001"]);
  });

  it("reports duplicate blocks, unknown tags, malformed targets, and independent missing fields", () => {
    const source = `/*\n * @scenario-id duplicate\n * @targets application:shop, made-up\n * @scenario does something\n * @unknown ignored\n */\n/* @scenario-id duplicate */`;
    const parsed = parseScenarioHeader(source, { file: "flow.integration.test.js" });
    expect(parsed.facts.headerCount).toBe(2);
    expect(parsed.facts.positionValid).toBe(true);
    expect(parsed.facts.syntaxValid).toBe(false);
    expect(parsed.facts.declared).toMatchObject({ flow: false, expectation: false });
    expect(parsed.issues.map(({ code }) => code)).toContain("multiple-scenario-headers");
    expect(parsed.issues.map(({ code }) => code)).toContain("invalid-target-reference");
    expect(parsed.issues.map(({ code }) => code)).toContain("invalid-scenario-metadata");
  });

  it("rejects duplicate tags and malformed scenario IDs as syntax errors", () => {
    const parsed = parseScenarioHeader("/*\n * @scenario-id Not a stable id\n * @scenario-id duplicate\n * @targets repository#unit:foo\n */", { file: "contract.integration.test.ts" });
    expect(parsed.facts.syntaxValid).toBe(false);
    expect(parsed.facts.declared!.scenarioId).toBe(true);
    expect(parsed.issues.map(({ code }) => code)).toContain("invalid-scenario-id");
    expect(parsed.issues.map(({ code }) => code)).toContain("invalid-scenario-metadata");
    expect(parsed.issues.map(({ code }) => code)).toContain("invalid-target-reference");
  });

  it("reports each required declaration independently when its tag is omitted", () => {
    const fields = [
      ["scenario-id", "scenarioId"], ["targets", "targets"], ["scenario", "scenario"], ["flow", "flow"], ["expect", "expectation"],
    ] as const;
    for (const [missingTag, fact] of fields) {
      const source = ["scenario-id", "targets", "scenario", "flow", "expect"]
        .filter((tag) => tag !== missingTag)
        .map((tag) => ` * @${tag} ${tag === "scenario-id" ? "a-stable-id" : tag === "targets" ? "repository" : "A concrete scenario detail."}`)
        .join("\n");
      const parsed = parseScenarioHeader(`/*\n${source}\n */`, { file: "scenario.integration.test.js" });
      expect(parsed.facts.declared![fact], `missing @${missingTag}`).toBe(false);
      for (const [, otherFact] of fields.filter(([tag]) => tag !== missingTag)) {
        expect(parsed.facts.declared![otherFact], `retained @${missingTag}`).toBe(true);
      }
    }
  });

  it("accepts all typed target forms and rejects invalid responsibility segments", () => {
    const make = (target: string) => parseScenarioHeader(`/*\n * @scenario-id scenario\n * @targets ${target}\n */`, { file: "scenario.integration.test.ts" });
    for (const target of ["repository", "application:web", "package:shared", "technical:desktop", "application:web#unit:orders", "application:web#responsibility:src/orders", "application:web#unit:orders#responsibility:src/orders"]) {
      expect(make(target).facts.syntaxValid, target).toBe(true);
    }
    for (const target of ["other:web", "repository#unit:orders", "application:web#responsibility:src/../secret", "application:web#responsibility:src//orders", "application:web#responsibility:/absolute"]) {
      expect(make(target).facts.syntaxValid, target).toBe(false);
    }
  });

  it("does not cascade fields when the header is absent and flags a late header", () => {
    const absent = parseScenarioHeader("import { test } from 'vitest';\ntest('works', () => {});", { file: "x.e2e.test.ts" });
    expect(absent.facts).toMatchObject({ headerCount: 0, declared: null });
    const late = parseScenarioHeader("import { test } from 'vitest';\n/* @scenario-id late */\ntest('works', () => {});", { file: "x.integration.test.ts" });
    expect(late.facts.positionValid).toBe(false);
    const ordinaryComment = parseScenarioHeader("// implementation detail\n/* @scenario-id late */\nexport {};", { file: "x.e2e.test.ts" });
    expect(ordinaryComment.facts.positionValid).toBe(false);
  });

  it("accepts legal shebang, license, and tool directive preambles", () => {
    const source = `#!/usr/bin/env node\n/*! SPDX-License-Identifier: MIT */\n// eslint-disable-next-line no-console\n// @ts-nocheck\n/* @scenario-id preamble-ok */\nexport {};`;
    const parsed = parseScenarioHeader(source, { file: "x.integration.test.ts" });
    expect(parsed.facts.positionValid).toBe(true);
  });

  it("treats only the closed placeholder vocabulary as an undeclared value", () => {
    const parsed = parseScenarioHeader("/*\n * @scenario-id TBD\n * @targets application:shop\n * @scenario saves a cart\n * @flow form to API\n * @expect TODO\n */", { file: "cart.e2e.test.ts" });
    expect(parsed.facts.declared).toMatchObject({ scenarioId: false, expectation: false, targets: true });
    expect("placeholderFields" in parsed.facts && parsed.facts.placeholderFields).toEqual({ "scenario-id": true, expect: true });
    expect(parsed.facts.syntaxValid).toBe(true);
  });

  it("parses Python line-comment headers without claiming Python AST support", () => {
    const parsed = parseScenarioHeader("#!/usr/bin/python\n# @scenario-id python-flow\n# @targets technical:desktop\n# @scenario Read a document.\n# @flow File to parser.\n# @expect Text is returned.\ndef test_reader(): pass\n", { file: "tests/reader.integration.py" });
    expect(parsed.facts.positionValid).toBe(true);
    expect(parsed.facts.declared!.expectation).toBe(true);
  });

  it("parses C# XML line comments and block comments without claiming C# AST support", () => {
    const lines = parseScenarioHeader("/// @scenario-id csharp-lines\n/// @targets technical:desktop\n/// @scenario Reads a document.\n/// @flow Bytes to parser.\n/// @expect Text is returned.\npublic void Read() {}", { file: "Reader.integration.test.cs" });
    expect(lines.facts.syntaxValid).toBe(true);
    expect(lines.facts.positionValid).toBe(true);
    expect(lines.facts.declared!.flow).toBe(true);
    const block = parseScenarioHeader("/*\n * @scenario-id csharp-block\n * @targets technical:desktop\n * @scenario Reads a document.\n * @flow Bytes to parser.\n * @expect Text is returned.\n */\npublic void Read() {}", { file: "Reader.integration.test.cs" });
    expect(block.facts.positionValid).toBe(true);
  });

  it("does not read comment-shaped text inside Python and C# strings as a header", () => {
    const python = parseScenarioHeader(`sample = """\n# @scenario-id fake-python\n# @targets repository\n"""\ndef sample(): pass`, { file: "sample.py" });
    const csharp = parseScenarioHeader('var sample = "/* @scenario-id fake-csharp */ // @targets repository";', { file: "Sample.cs" });
    expect(python.facts.headerCount).toBe(0);
    expect(csharp.facts.headerCount).toBe(0);
  });

  it("ignores comment markers in nested templates, regex literals, and TSX text while retaining real comment positions", () => {
    const template = "const message = `outer ${`inner ${value}`}\n/* @scenario-id fake-template\n * @targets repository\n */`;";
    const regex = String.raw`const pattern = /\/\* @scenario-id fake-regex \*\//;`;
    const jsx = 'const view = <div>/* @scenario-id fake-jsx */</div>;';
    for (const [source, file] of [[template, "sample.ts"], [regex, "sample.ts"], [jsx, "sample.tsx"]]) {
      expect(parseScenarioHeader(source, { file }).facts.headerCount, file).toBe(0);
    }

    const realComments = `/*
 * @scenario-id leading-header
 * @targets package:analyzer
 * @scenario The module accepts one real metadata block.
 * @flow Parse source and classify comment token positions.
 * @expect Only lexical comments are returned.
 */
const value = 1;
/* @scenario-id after-code */`;
    const parsed = parseScenarioHeader(realComments, { file: "sample.ts" });
    expect(parsed.facts.headerCount).toBe(2);
    expect(parsed.blocks.map(({ facts }) => facts.positionValid)).toEqual([true, false]);
    expect(parsed.issues.map(({ code }) => code)).toContain("scenario-header-position");
  });
});
