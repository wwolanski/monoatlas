import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { expect, it } from "vitest";

import { sourceFacts } from "#src/features/analysis/infrastructure/eslint/oxlint-source-facts.js";

it("converts byte offsets to UTF-16 locations across Unicode and CRLF", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-source-facts-"));
  try {
    const file = path.join(directory, "source.ts");
    const before = 'const emoji = "😀";\r\n  ';
    const selected = 'export let café = "😀";\r\n  café';
    fs.writeFileSync(file, before + selected + ";\r\n");
    const offset = Buffer.byteLength(before);
    const length = Buffer.byteLength(selected);
    const facts = sourceFacts()(file, "QUALITY-010", { offset, length, line: 2, column: 3 });
    expect(facts).toEqual({ line: 2, column: 3, endLine: 3, endColumn: 7 });

    const start = 'const emoji = "😀";\r\n  export let café = "😀";\r\n  ';
    expect(sourceFacts()(file, "QUALITY-010", {
      offset: Buffer.byteLength(start), length: Buffer.byteLength("café"), line: 3, column: 3,
    })).toEqual({ line: 3, column: 3, endLine: 3, endColumn: 7 });

    const firstLine = 'const emoji = "😀"';
    expect(sourceFacts()(file, "QUALITY-010", {
      offset: Buffer.byteLength(firstLine), length: 1, line: 1, column: Buffer.byteLength(firstLine) + 1,
    })).toEqual({ line: 1, column: firstLine.length + 1, endLine: 1, endColumn: firstLine.length + 2 });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
