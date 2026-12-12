import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";

import { seedArchive } from "@explorer/features/seed-design/application/use-cases/seed-archive.js";

describe("seed archive", () => {
  it("includes generated file bytes, metadata files, and explicit empty directories", () => {
    const archive = unzipSync(seedArchive({ entries: [
      { kind: "file", path: "apps/client/src/main.ts", content: "export {}\n" },
      { kind: "file", path: ".monoatlas/config.yaml", content: "version: 1\n" },
      { kind: "directory", path: "apps/client/src/empty" },
      { kind: "directory", path: "apps/client" },
      { kind: "file", path: "constructor/test.ts", content: "Łódź" },
    ] } as never));

    expect(strFromU8(archive["apps/client/src/main.ts"])).toBe("export {}\n");
    expect(strFromU8(archive[".monoatlas/config.yaml"])).toBe("version: 1\n");
    expect(strFromU8(archive["constructor/test.ts"])).toBe("Łódź");
    expect(Object.keys(archive)).toContain("apps/client/src/empty/");
  });

  it.each([
    { path: "../outside", kind: "file", content: "x" },
    { path: "/absolute", kind: "file", content: "x" },
    { path: "bad\\path", kind: "file", content: "x" },
  ])("rejects unsafe path $path", (entry) => {
    expect(() => seedArchive({ entries: [entry] } as never)).toThrow(/invalid generated path/);
  });

  it("fails clearly when a generated file has no content", () => {
    expect(() => seedArchive({ entries: [{ path: "src/missing.ts", kind: "file" }] } as never))
      .toThrow('generated file "src/missing.ts" has no content');
  });
});
