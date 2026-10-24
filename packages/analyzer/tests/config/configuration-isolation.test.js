import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { materializeRepositoryConfig, resolveRepositoryConfig } from "@repoatlas/analyzer/config";

describe("configuration interpretation", () => {
  it("resolves explicit values independently of repository state and CWD", () => {
    const authored = materializeRepositoryConfig({
      paths: { source: "./client//src/", tsconfig: null },
      tools: { knip: { directory: "./client/" } },
    });
    const spies = ["existsSync", "statSync", "readFileSync", "readdirSync"].map((method) =>
      vi.spyOn(fs, method).mockImplementation(() => { throw new Error("Unexpected filesystem discovery"); }));
    spies.push(vi.spyOn(process, "cwd").mockImplementation(() => { throw new Error("Unexpected CWD lookup"); }));
    try {
      expect(resolveRepositoryConfig(authored, "/repository")).toMatchObject({
        root: "/repository", paths: { source: "client/src" }, tools: { knip: { directory: "client" } },
      });
      expect(resolveRepositoryConfig(authored, "/another-repository")).toMatchObject({
        root: "/another-repository", paths: { source: "client/src" }, tools: { knip: { directory: "client" } },
      });
      expect(authored.paths.source).toBe("./client//src/");
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
