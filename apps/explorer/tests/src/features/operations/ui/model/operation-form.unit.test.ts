import { describe, expect, it } from "vitest";

import { argsPreview, makeOperationItems, toArgs, visibleMutation } from "@explorer/features/operations/ui/model/operation-form.js";
import type { BrowserOperationCatalog, BrowserOperationCommand } from "@monoatlas/cli/operations";

const command: BrowserOperationCommand = {
  summary: "Apply a plan",
  usage: "<request.json> [options]",
  arguments: [{ name: "<request.json>", description: "Request file", required: true, repeatable: false }],
  options: {
    "--save": { description: "Save changes", kind: "boolean", repeatable: false },
    "--output": { description: "Write output", kind: "path", repeatable: false },
  },
  examples: [],
  notes: [],
  mutation: { effect: "conditional", writeWhen: [{ flag: "--save", present: true }] },
  outputWrites: true,
};

describe("operation form model", () => {
  it("serializes positionals, repeated values and quoted command previews", () => {
    const args = toArgs("plan", command, "", { "<request.json>": "requests/change request.json" }, {
      "--save": true,
      "--output": ["one.json", "two.json"],
    }, "", "");

    expect(args).toEqual(["plan", "requests/change request.json", "--save", "--output", "one.json", "--output", "two.json"]);
    expect(argsPreview(args)).toContain("'requests/change request.json'");
  });

  it("reviews conditional writes only when all declared conditions match and always reviews output files", () => {
    const seed: BrowserOperationCommand = {
      ...command,
      outputWrites: false,
      mutation: { effect: "conditional", writeWhen: [
        { flag: "--dry-run", present: false },
        { flag: "--list-presets", present: false },
      ] },
    };

    expect(visibleMutation(seed, { "--dry-run": false, "--list-presets": false })).toBe(true);
    expect(visibleMutation(seed, { "--dry-run": false, "--list-presets": true })).toBe(false);
    expect(visibleMutation(command, { "--save": false, "--output": "result.json" })).toBe(true);
  });

  it("reviews mutating testing operations and catalogs plan and help subcommands", () => {
    const tests: BrowserOperationCommand = {
      ...command,
      mutation: { effect: "operation", operations: { run: { effect: "execute", mayWrite: true }, inspect: { effect: "read" } } },
    };
    expect(visibleMutation(tests, {}, undefined, "run")).toBe(true);
    expect(visibleMutation(tests, {}, undefined, "inspect")).toBe(false);

    const catalog = {
      groups: { changes: "Changes" },
      commands: { plan: command, tests, help: command },
      topics: {
        tests: { inspect: { summary: "Inspect", usage: [], flags: [], examples: [], notes: [], mutation: { effect: "read" } } },
        plan: { feature: { summary: "Feature change", examples: [], notes: [], mutation: { effect: "read" } } },
        help: { groups: ["changes"], output: { summary: "Output", usage: [], flags: [], examples: [], notes: [], mutation: { effect: "read" } } },
        output: { summary: "Output", usage: [], flags: [], examples: [], notes: [], mutation: { effect: "read" } },
      },
    } satisfies BrowserOperationCatalog;
    const ids = makeOperationItems(catalog).map(({ id }) => id);
    expect(ids).toContain("plan:feature");
    expect(ids).toContain("help-plan:feature");
    expect(ids).toContain("help-tests:inspect");
  });
});
