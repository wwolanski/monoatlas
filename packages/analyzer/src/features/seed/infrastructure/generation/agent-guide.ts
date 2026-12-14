export const REPOSITORY_AGENT_GUIDE = `---
name: matlas
description: How to work with MonoAtlas and CodeGraph.
---

# Working with MonoAtlas and CodeGraph in this repository

MonoAtlas checks this repository for compliance with its architecture and good coding practices. All changes to the structure or choice of implementation must follow the repository’s MonoAtlas rules.

**Choose tools according to your needs.** Start with the question you need to answer. Choose a tool that can provide the missing information. Change your approach when you reach the limits of the index, the architecture, or the runtime environment.

## Choosing a tool

| What you want to find out | Where to start |
| --- | --- |
| Where code lives or how it works, including call paths and consumers | Use \`codegraph_explore\` (MCP). Provide a known path, a symbol, or a few short terms from the code. |
| Who owns the code, which public entry point, port, or rule applies, or which tests are related | Use \`matlas context PATH\` or \`matlas context --symbol SYMBOL\`. If the name is ambiguous, supply both arguments. Use \`matlas inspect-rule ID\` for rule details. |
| An exact filename, literal, message, IPC channel name, or test ID | Use \`rg --files\` to find a path and \`rg -n -F\` to find literal matches. If you already know which manifest, configuration file, or CI workflow you need, read it directly. |
| Whether a test belongs to a gate or is ready to run | Use \`matlas tests inspect\` to read the declarations. Add \`--select /system/gates\` to narrow the results to gates. If the task calls for a test run, choose the suite and variant in \`matlas tests run\`. Check the prerequisites and execution status. |
| Whether the code still follows the architecture after a change | Use \`matlas check --owner ID\` when you know the owner or \`matlas check --affected PATH\` when you start from a changed file. Trace the full flow for changes to the architecture, contracts, ports, or multiple modules. For simple, local fixes, a quick check and tests are enough. |

## Combining results

- **From a call to an adapter.** When CodeGraph leads you to a port, ask MonoAtlas about the service factory or composition function. If the binding is only a candidate or remains unknown, inspect the arguments passed to the function and the code that selects the adapter.

- **From the graph to a process boundary.** If an edge or the other end of a protocol is missing, search for a shared method, channel, or command name. Check both ends and how the contract is validated. If the index is out of date or the code falls outside it, use the current source.

- **From a list of tests to evidence.** A \`linked test\` is a suite linked through a static import. Find the file under \`Related test files\` and read the assertion. For an \`owner candidate\`, search the suite’s files for the operation. To find tests that go through HTTP or IPC, also search for the operation name or \`@targets\` in scenario headers. Distinguish between the suite declaration, the behavior the assertion checks, and the result of the run.

- **From a report to a decision.** Scope the check to the affected owners or paths. If there are existing issues, use the same command to save reports before and after the change, then compare them with \`matlas review\`. Check whether the scopes are comparable, which rules are active, and what the checks cover, especially when a diagnostic disappears. Read a large report once and extract the fields you need using output selection or \`jq\`.

When investigating a flow or the impact of a change, identify the relevant path from entry point to effect, the boundary condition, the consumers, and the contracts. Check the sources behind your findings, the most relevant assertion, the verification status, and any gaps that could affect your decision.

## Usage examples

### 1. Reading the public catalog

> “Where does the server get the data for the public catalog?”

1. \`codegraph_explore "public catalog server"\` uses words from the question to find, among other things, the PostgreSQL adapter and the name \`createPostgresStore\`.
2. \`matlas context --symbol createPostgresStore\` uses the name found in the previous step. It shows that \`createLibraryModule\` passes this adapter to \`createLibraryService\` as a \`LibraryStore\` and points to related tests.
3. After you change the composition, \`matlas check --owner application:api\` checks the required port bindings (\`BOUNDARY-063\`), among other things.

### 2. Retrying a failed export

Use \`codegraph_explore 'retry failed export'\` to find the entry point and the service. \`matlas context --symbol createExportService\` helps you locate the owner, the code that wires up the write port, and the tests. Check the source to see when a worker can reclaim the job. In the test, look for an assertion that a retry preserves the ID and that a concurrent attempt does not create a second job.

### 3. Changing a shared IPC message

Start with CodeGraph using the channel name or the symbols for the sender and receiver. Trace both ends of the communication and any downstream consumers. If either end is missing from the graph, search for the literal channel name with \`rg -n -F\`. Running \`matlas context PATH\` on the contract declaration helps you identify its owner and public entry point. Choose tests that cover message validation and handling on both sides of the process boundary.

---

# Working with MonoAtlas

\`matlas check\` runs the enabled checks for repository structure, module boundaries
and code quality. With the repository's dependencies installed, the local CLI is
available from the repository root through \`npm exec --no -- matlas\` or \`pnpm exec matlas\`.

\`\`\`bash
npm exec --no -- matlas check
\`\`\`

\`check --since HEAD\` checks workspaces affected by changes since \`HEAD\`.
\`check --affected PATH\` selects the workspaces affected by a path, and
\`check --owner WORKSPACE_ID\` limits the check to one workspace.
\`check --help\` lists all check options.

## Other commands

- \`context PATH\` or \`context --symbol NAME\` shows code ownership, public entries,
  observed consumers and related tests.
- \`inspect PATH\` explains which rules apply to a path. \`options PATH\` shows
  the available architecture choices.
- \`rules --search QUERY\` searches the rule catalog. \`inspect-rule ID --format text\`
  describes a requirement, its rationale and repair guidance.
  \`inspect-rule --workspace ID\` covers repository-owned rules.
- \`tests inspect\`, \`tests run\` and \`tests verify\` cover test inventory, execution
  and verification of recorded evidence when the repository declares a testing system.
- \`check --output FILE\` saves a report. \`report FILE\` reads it, and
  \`review BEFORE.json AFTER.json\` compares reports with the same scope.
  \`help output\` describes options for saving and viewing results.
- \`plan\`, \`validate-plan\` and \`apply\` cover architecture change planning,
  validation and application. \`apply --dry-run\` previews a plan, and
  \`sync --dry-run\` previews tooling metadata updates.
  \`help plan add-feature\` shows an example request.

\`matlas --help\` lists command groups. \`matlas COMMAND --help\` shows the
syntax and options for a command.
`;
