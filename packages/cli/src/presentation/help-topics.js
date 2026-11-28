import { testingExamples } from "#cli/commands/testing-examples.js";

export const helpGroups = {
  explore: "Find code, owners and architecture decisions.",
  policy: "Search rules and inspect their requirements and controls.",
  verify: "Check changes, run tests and review saved reports.",
  change: "Plan, preview and apply architecture changes.",
  setup: "Adopt RepoAtlas or generate a new project.",
};

export const testingTopics = {
  inspect: {
    summary: "Inspect the declared test system and static findings.",
    usage: [""],
    flags: [],
    examples: [""],
    notes: ["Reads configuration, test inventory and static findings without starting a runner."],
  },
  discover: {
    summary: "Ask a runner which tests it selects for a suite.",
    usage: ["--suite ID [--variant ID]"],
    flags: ["--suite", "--variant"],
    examples: ["--suite repository-unit --variant default"],
    notes: ["Discovers each required variant unless you select one. Use run to execute the selected tests."],
  },
  run: {
    summary: "Execute a suite, a suite variant or a gate.",
    usage: ["--suite ID [--variant ID]", "--gate ID [--force]"],
    flags: ["--suite", "--variant", "--gate", "--force"],
    examples: ["--suite repository-unit --variant default", "--gate release --force"],
    notes: ["A suite run executes all required variants unless you select one. A gate run selects its declared variants.",
      "Exit codes: 0 passed, 1 test or policy failure, 2 configuration or execution error, 3 insufficient or stale evidence."],
  },
  verify: {
    summary: "Verify a gate against recorded or supplied test evidence.",
    usage: ["--gate ID [--evidence FILE]"],
    flags: ["--gate", "--evidence"],
    examples: ["--gate release", "--gate release --evidence evidence.json"],
    notes: ["A passing gate requires fresh evidence for every required suite, variant and shard."],
  },
  import: {
    summary: "Import recorded test evidence from JSON.",
    usage: ["--evidence FILE"],
    flags: ["--evidence"],
    examples: ["--evidence evidence.json"],
    notes: ["Import reads the file as data. Imported evidence needs trusted provenance to count as CI proof."],
  },
  schema: {
    summary: "Print the JSON Schema for testingSystem.",
    usage: [""],
    flags: [],
    examples: [""],
    notes: ["Works without repository configuration. The schema response includes the testingSystemConfigSchema used by the analyzer."],
  },
  example: {
    summary: "Show a complete repository configuration for a test runner.",
    usage: ["[--profile NAME]"],
    flags: ["--profile"],
    examples: Object.keys(testingExamples).map((name) => `--profile ${name}`),
    notes: [
      "Omit --profile to show all configurations. Works without repository configuration.",
      ...Object.entries(testingExamples).map(([name, { description }]) => `${name} — ${description}`),
      "The native Node runner uses its built-in TypeScript loader. Custom runners use the repoatlas.test-bridge/v1 protocol described in docs/testing.md.",
    ],
  },
};
