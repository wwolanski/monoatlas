import path from "node:path";

import { describe, expect, it } from "vitest";

import { parseArguments } from "#cli/arguments.js";
import { runMonoAtlas } from "#cli/run-cli.js";

function parseCommand(argv: string[]) {
  const parsed = parseArguments(argv);
  if (!("output" in parsed)) throw new Error("Expected an executable command");
  return parsed;
}

describe("analysis CLI options", () => {
  it("collects repeated owner and affected paths without forwarding analysis controls", () => {
    const selected = parseCommand(["lint", "--owner", "client", "--owner=shared", "--workers=3", "--fix"]);
    expect(selected.scope).toEqual({ mode: "selected", owners: ["client", "shared"] });
    expect(selected.execution).toEqual({ concurrency: 3 });
    expect(selected.forwarded).toEqual(["--fix"]);

    const qualified = parseCommand(["check", "--owner", "application:api", "--owner=package:api"]);
    expect(qualified.scope).toEqual({ mode: "selected", owners: ["application:api", "package:api"] });
    expect(qualified.forwarded).toEqual([]);

    const affected = parseCommand(["repo", "--affected", "apps/client/src/a.ts", "--affected=packages/shared/src/b.ts"]);
    expect(affected.scope).toEqual({ mode: "affected", paths: ["apps/client/src/a.ts", "packages/shared/src/b.ts"] });
    expect(affected.forwarded).toEqual([]);

    const afterSeparator = parseCommand(["lint", "--", "--owner", "client", "--workers=2"]);
    expect(afterSeparator.scope).toBeUndefined();
    expect(afterSeparator.forwarded).toEqual(["--", "--owner", "client", "--workers=2"]);
  });

  it("owns --detailed as a check presentation flag", () => {
    expect(parseArguments(["check", "--detailed"])).toMatchObject({ detailed: true, forwarded: [] });
    expect(parseArguments(["--detailed"])).toMatchObject({ command: "check", detailed: true, forwarded: [] });
    expect(parseCommand(["check"]).detailed).toBe(false);
    expect(() => parseArguments(["check", "--detailed=true"])).toThrow(/does not take a value/);
    expect(() => parseArguments(["lint", "--detailed"])).toThrow(/Unknown matlas lint option/);
  });

  it("parses execution limits and resolves the cache path from the invocation directory", () => {
    const parsed = parseCommand([
      "typecheck", "--memory-budget=4096", "--worker-memory", "1024", "--timeout=9000", "--analysis-cache", ".cache/monoatlas",
    ]);
    expect(parsed.execution).toEqual({ memoryBudgetMb: 4096, workerMemoryMb: 1024, timeoutMs: 9000 });
    expect(parsed.cacheDirectory).toBe(path.resolve(process.cwd(), ".cache/monoatlas"));
  });

  it("preserves inline values owned by non-analysis commands", () => {
    expect(parseArguments(["options", "src/features/orders", "--decision=ui-state-selectors", "--value=directory"]).forwarded)
      .toEqual(["src/features/orders", "--decision=ui-state-selectors", "--value=directory"]);
    expect(parseArguments(["plan", "request.json", "--save=plan.json"]).forwarded)
      .toEqual(["request.json", "--save=plan.json"]);
  });

  it("rejects missing values, invalid integers, duplicate scalar controls, and mixed scopes", () => {
    for (const argv of [
      ["check", "--owner"],
      ["check", "--affected="],
      ["check", "--workers", "0"],
      ["check", "--timeout", "1.5"],
      ["check", "--workers", "2", "--workers=3"],
      ["check", "--analysis-cache", "a", "--analysis-cache=b"],
      ["check", "--owner", "client", "--affected", "apps/client/a.ts"],
      ["check", "--owner", "client", "--since", "HEAD"],
      ["check", "--affected", "apps/client/a.ts", "--since", "HEAD"],
      ["check", "--since", "HEAD", "--since", "HEAD"],
    ]) expect(() => parseArguments(argv)).toThrow(/requires|positive integer|may only be specified once|mutually exclusive/);
  });

  it("limits analysis controls to analysis commands and documents them in command help", async () => {
    expect(() => parseArguments(["seed", "--owner", "client"])).toThrow(/Unknown matlas seed option/);
    const output: string[] = [];
    await runMonoAtlas({ argv: ["check", "--help"], write: (line) => output.push(line) });
    const help = output.join("\n");
    for (const flag of ["--detailed", "--owner", "--affected", "--since", "--workers", "--memory-budget", "--worker-memory", "--timeout", "--analysis-cache"]) {
      expect(help).toContain(flag);
    }
  });
});
