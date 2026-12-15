import { testingExamples } from "#cli/commands/testing-examples.js";

export const helpGroups: Record<string, string> = {
  verify: "Checks, tests and reports.",
  explore: "Code ownership and architecture (context, inspect, options).",
  policy: "Rule catalog and requirements (rules, inspect-rule).",
  change: "Architecture change planning and application.",
  setup: "Repository configuration and project generation.",
};

export const testingTopics: Record<string, {
  summary: string;
  usage: string[];
  flags: string[];
  examples: string[];
  notes: string[];
}> = {
  inspect: {
    summary: "Inspect the declared test system and static findings.",
    usage: ["[--file PATH]"],
    flags: ["--file"],
    examples: ["", "--file packages/analyzer/tests/example.unit.test.ts"],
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
      "The native Node runner uses its built-in TypeScript loader. Custom runners use the monoatlas.test-bridge/v1 protocol.",
    ],
  },
  migrate: {
    summary: "Preview or apply the testing system migration to v3.",
    usage: ["[--profile preserve|recommended] [--save FILE] [--apply]"],
    flags: ["--profile", "--save", "--apply"],
    examples: ["", "--profile recommended --save migration.json", "--profile preserve --apply"],
    notes: ["The default profile is preserve. Review the preview before repeating the command with --apply.",
      "Each invocation generates a new plan. Use --save to write a copy of the plan to a new file."],
  },
};

export const outputTopic = {
  summary: "Select, page and save command output.",
  usage: [
    "matlas <command> [arguments] --output FILE",
    "matlas <command> [arguments] --full",
    "matlas <command> [arguments] --select POINTER [--offset N] [--limit N]",
    "matlas report <file> [--select POINTER] [--offset N] [--limit N]",
  ],
  examples: [
    "matlas check --since HEAD --output /tmp/check.json",
    "matlas report /tmp/check.json --select /diagnostics --limit 10",
    "matlas report /tmp/check.json --select /diagnostics --offset 10 --limit 10",
  ],
  notes: [
    "Check shows all findings and analysis errors in text and returns the complete report in JSON.",
    "Other commands can preview large responses. Use --full for the entire response in the selected format.",
    "Choose one of --output, --full or selection/paging. Use JSON format with --output, --select or paging.",
    "Use --output to capture the complete JSON at an unused path. Capture reports outside the repository when comparing revisions.",
    "For commands that write files or execute tests, capture with --output and browse with matlas report. Choose a path separate from files the plan or test runner creates.",
    "With init, file output and selection/paging require --proposal. With plan --save, use distinct paths for the plan and report.",
  ],
  selectionNotes: [
    "Use --select and paging on read-only commands, dry runs or saved reports.",
    "Escape ~ as ~0 and / as ~1 within a pointer segment. For example, /a~1b selects the key a/b.",
    "Pages use monoatlas.output-page/v1. The selected collection keeps its type under value. Oversized entries show their child pointer.",
    "Use nextOffset for the next page. A null nextOffset marks the final page.",
    "Object keys follow JSON source order, with integer-index keys ordered numerically first. Offset and limit slice long strings in UTF-16 code units.",
    "The default offset is 0 and page size is 12, up to 50. The rules command has separate search and paging options.",
  ],
};
