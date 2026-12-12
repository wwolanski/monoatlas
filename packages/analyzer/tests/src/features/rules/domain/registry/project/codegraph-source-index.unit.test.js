import { describe, expect, it } from "vitest";

import { missingCodeGraphPatterns } from "#src/features/architecture/domain/codegraph-source-index.js";
import { codeGraphSourceIndexRules } from "#src/features/rules/domain/registry/project/codegraph-source-index.js";

const portPattern = "!**/application/ports/out/";
const adapterPattern = "!**/infrastructure/adapters/out/";

describe("CodeGraph root ignore requirements", () => {
  it.each([
    ["TOOLING-011", portPattern],
    ["TOOLING-012", adapterPattern],
  ])("publishes the required opt-in and repair for %s", (code, pattern) => {
    const definition = codeGraphSourceIndexRules[code];
    expect(definition).toMatchObject({ code, certainty: "deterministic", defaultSeverity: "warning" });
    expect(definition.fix).toContain(pattern);
  });

  it("reports both requirements when root .gitignore is missing", () => {
    expect(missingCodeGraphPatterns(null).map(({ pattern }) => pattern)).toEqual([portPattern, adapterPattern]);
  });

  it("recognizes complete lines with CRLF and ignores commented or indented patterns", () => {
    expect(missingCodeGraphPatterns(`out/\r\n${portPattern} \r\n${adapterPattern}`)).toEqual([]);
    expect(missingCodeGraphPatterns(`# ${portPattern}\r\n ${portPattern}\r\n${adapterPattern}`).map(({ pattern }) => pattern))
      .toEqual([portPattern]);
  });
});
