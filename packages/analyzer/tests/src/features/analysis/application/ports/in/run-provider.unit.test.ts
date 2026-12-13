import { describe, expect, it, vi } from "vitest";

import { createRunProvider } from "#src/features/analysis/application/ports/in/run-provider.js";

describe("workspace provider port", () => {
  it.each([
    ["clients", "runClients"], ["servers", "runServers"], ["tools", "runTools"],
    ["system", "runSystem"], ["testing-static", "runTesting"], ["typecheck-project", "runTypecheckProject"],
  ])("invokes only the supplied %s operation with the caller's context", async (id, operation) => {
    const run = vi.fn().mockResolvedValue({ diagnostics: [] });
    const runProvider = createRunProvider({ [operation]: run });
    const context = { root: "repository" };
    await expect(runProvider(id, context)).resolves.toEqual({ diagnostics: [] });
    expect(run).toHaveBeenCalledExactlyOnceWith(context);
  });

  it.each(["clients", "constructor", "unknown"])("rejects unavailable provider %s", async (id) => {
    const runProvider = createRunProvider({});
    await expect(runProvider(id, {})).rejects.toThrow(`Unsupported workspace provider "${id}".`);
  });
});
