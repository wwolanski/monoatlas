/*
 * @scenario-id monoatlas-analyzer-repository-migration-import-order
 * @targets package:analyzer
 * @scenario preserves the existing alphabetic convention in the planned source, including multiline imports
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: preserves the existing alphabetic convention in the planned source, including multiline imports
 */

import { describe, expect, it } from "vitest";

import { preserveMigrationImportOrder } from "#src/features/changes/infrastructure/adapters/out/repository/migration-import-order.js";

const change = 'import { change } from "@/features/orders/infrastructure/api/change.js";';
const list = 'import { list } from "@/features/orders/infrastructure/api/list.js";';
const movedChange = change.replace("/api/", "/api/write/");
const movedList = list.replace("/api/", "/api/read/");

describe("planned import ordering after migration", () => {
  it("preserves the existing alphabetic convention in the planned source, including multiline imports", () => {
    const multiline = change.replace("{ change }", "{\n  change,\n}");
    const movedMultiline = multiline.replace("/api/", "/api/write/");
    const body = "\n\nexport const api = { change, list };\n";
    expect(preserveMigrationImportOrder("gateway.ts", `${multiline}\n${list}${body}`,
      `${movedMultiline}\n${movedList}${body}`)).toBe(`${movedList}\n${movedMultiline}${body}`);
  });

  it.each(["\n// initialization order matters\n", '\nimport "./initialize.js";\n', "\nconst boundary = true;\n"])(
    "preserves comment, side-effect and statement barriers: %s", (barrier) => {
      const rewritten = `${movedChange}${barrier}${movedList}`;
      expect(preserveMigrationImportOrder("gateway.ts", `${change}${barrier}${list}`, rewritten)).toBe(rewritten);
    },
  );

  it("keeps unsorted groups, unrelated directories, type/value groups and unchanged paths untouched", () => {
    for (const [original, rewritten] of [
      [`${list}\n${change}`, `${movedList}\n${movedChange}`],
      [`${change}\n${list.replace("/api/", "/cache/")}`, `${movedChange}\n${movedList.replace("/api/read/", "/cache/")}`],
      [`${change.replace("import", "import type")}\n${list}`, `${movedChange.replace("import", "import type")}\n${movedList}`],
      [`${change}\n${list}`, `${change}\n${list}`],
    ]) expect(preserveMigrationImportOrder("gateway.ts", original, rewritten)).toBe(rewritten);
  });

  it("retains CRLF and stays deterministic when called on already rewritten source", () => {
    const result = preserveMigrationImportOrder("gateway.ts", `${change}\r\n${list}\r\n`, `${movedChange}\r\n${movedList}\r\n`);
    expect(result).toBe(`${movedList}\r\n${movedChange}\r\n`);
    expect(preserveMigrationImportOrder("gateway.ts", result, result)).toBe(result);
  });

  it("supports the configured source alias and leaves attached leading comments in place", () => {
    const original = `${change}\n${list}`.replaceAll("@/", "#client/");
    const rewritten = `${movedChange}\n${movedList}`.replaceAll("@/", "#client/");
    expect(preserveMigrationImportOrder("gateway.ts", original, rewritten, "#client"))
      .toBe(`${movedList}\n${movedChange}`.replaceAll("@/", "#client/"));
    expect(preserveMigrationImportOrder("gateway.ts", `// first adapter\n${original}`, `// first adapter\n${rewritten}`, "#client"))
      .toBe(`// first adapter\n${rewritten}`);
  });
});
