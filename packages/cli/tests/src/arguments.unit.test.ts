import { describe, expect, it } from "vitest";

import { parseArguments } from "#cli/arguments.js";

describe("lint file arguments", () => {
  it("forwards repeated literal files with their values", () => {
    const parsed = parseArguments(["lint", "--owner", "application:web", "--eslint-only", "--file", "src/a.ts", "--file=src/b.ts"]);
    expect(parsed).toMatchObject({ scope: { mode: "selected", owners: ["application:web"] },
      forwarded: ["--eslint-only", "--file", "src/a.ts", "--file", "src/b.ts"] });
  });
  it("requires a file value", () => {
    expect(() => parseArguments(["lint", "--file"])).toThrow(/requires PATH/);
  });
});
