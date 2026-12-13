import { describe, expect, it } from "vitest";

import { loadBrowserOperationCatalog } from "#cli/browser-operations.js";
import { commandCatalog, presentationOptions } from "#cli/command-catalog.js";
import { writesDuringCommand } from "#cli/output-options.js";
import { helpGroups, outputTopic, testingTopics } from "#cli/presentation/help-topics.js";
import { planRequestTopics } from "#cli/presentation/plan-requests.js";

describe("browser operation catalog", () => {
  it("projects every CLI command, group, testing operation and change request kind", async () => {
    const catalog = await loadBrowserOperationCatalog();

    expect(Object.keys(catalog.commands)).toEqual(Object.keys(commandCatalog));
    expect(catalog.groups).toEqual(helpGroups);
    expect(Object.keys(catalog.topics.tests)).toEqual(Object.keys(testingTopics));
    expect(Object.keys(catalog.topics.plan)).toEqual(Object.keys(planRequestTopics));
    expect(catalog.topics.help).toMatchObject({ groups: Object.keys(helpGroups), output: outputTopic });
    expect(JSON.stringify(catalog)).not.toContain("[Function");
  });

  it("keeps command forms and option types aligned with the CLI syntax", async () => {
    const catalog = await loadBrowserOperationCatalog();
    const { commands } = catalog;

    expect(commands.context.forms).toEqual([
      expect.objectContaining({ id: "path", arguments: [expect.objectContaining({ required: true })] }),
      expect.objectContaining({ id: "symbol", arguments: [expect.objectContaining({ required: false })], requiredOptions: ["--symbol"] }),
    ]);
    expect(commands["inspect-rule"].forms?.map(({ id }) => id)).toEqual(["builtin", "workspace", "provider"]);
    expect(commands["inspect-rule"].forms?.[1].requiredOptions).toEqual(["--workspace"]);
    expect(commands.check.options["--workers"]).toMatchObject({ kind: "number", value: "N" });
    expect(commands.check.options["--owner"]).toMatchObject({ kind: "text", repeatable: true });
    expect(commands.seed.options["--feature-decision"]).toMatchObject({ repeatable: true });
    expect(commands.seed.options["--preset"]).toMatchObject({ repeatable: true });
    expect(commands.options.options["--decision"]).toMatchObject({ repeatable: false });
    expect(commands.report.options).not.toHaveProperty("--output");
    expect(commands.check.outputWrites).toBe(true);
    expect(commands.report.outputWrites).toBeUndefined();
    expect(commands.help.outputWrites).toBeUndefined();
    expect(commands.rules.options["--limit"]).toMatchObject({ kind: "number" });
    expect(commands.seed.options["--design"]).toMatchObject({ kind: "path", value: "FILE|-" });
    expect(commands.seed.options["--design"]).not.toHaveProperty("choices");
    expect(commands.seed.options["--extension"]).toMatchObject({ kind: "text", repeatable: true });
    expect(commands.routes.options["--adopt"]).toMatchObject({ value: "METHOD /path", repeatable: true });
    expect(commands.routes.options["--adopt-weaker"]).toMatchObject({ value: "METHOD /path", repeatable: true });
    expect(commands.routes.mutation).toMatchObject({ effect: "conditional", writeWhen: [{ flag: "--save", present: true }] });
    expect(catalog.topics.plan["configure-fastify-routes"].examples[0].expectedFingerprint).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(commands.tests.options["--suite"]).toMatchObject({ value: "ID" });
    for (const [name, definition] of Object.entries(commandCatalog)) {
      const expected = new Set(Object.keys(definition.options));
      if (name !== "help") {
        for (const flag of Object.keys(presentationOptions)) {
          if (name === "report" && flag === "--output") continue;
          if (name === "rules" && ["--offset", "--limit"].includes(flag)) continue;
          expected.add(flag);
        }
        expected.add("--help");
        expected.add("-h");
      }
      expect(Object.keys(commands[name].options).sort(), `${name} options`).toEqual([...expected].sort());
    }
    for (const [name, definition] of Object.entries(testingTopics)) {
      expect(catalog.topics.tests[name].flags).toEqual([
        ...definition.flags,
        "--format",
        ...Object.keys(presentationOptions).filter((flag) => !definition.flags.includes(flag)),
      ]);
      expect(Object.keys(catalog.topics.tests[name].options ?? {})).toEqual([
        ...definition.flags,
        "--format",
        ...Object.keys(presentationOptions).filter((flag) => !definition.flags.includes(flag)),
      ]);
    }
  });

  it("describes file writes and runner execution using the CLI output policy", async () => {
    const { commands, topics } = await loadBrowserOperationCatalog();

    expect(commands.init.mutation).toMatchObject({ effect: "conditional" });
    expect(commands.sync.mutation).toEqual({ effect: "conditional", writeWhen: [{ flag: "--dry-run", present: false }] });
    expect(commands.plan.mutation).toEqual({ effect: "conditional", writeWhen: [{ flag: "--save", present: true }] });
    expect(commands.tests.mutation.effect).toBe("operation");
    expect(commands.tests.mutation).toEqual(commandCatalog.tests.mutation);
    expect(topics.tests.run.mutation).toMatchObject({ effect: "execute", mayWrite: true });
    expect(topics.tests.import.mutation).toMatchObject({ effect: "write" });

    expect(writesDuringCommand("init", [])).toBe(true);
    expect(writesDuringCommand("init", ["--proposal"])).toBe(false);
    expect(writesDuringCommand("lint", ["--fix"])).toBe(true);
    expect(writesDuringCommand("plan", ["request.json", "--save=plan.json"])).toBe(true);
    expect(writesDuringCommand("tests", ["inspect"])).toBe(false);
    expect(writesDuringCommand("tests", ["discover"])).toBe(true);
    expect(writesDuringCommand("tests", ["import"])).toBe(true);
  });
});
