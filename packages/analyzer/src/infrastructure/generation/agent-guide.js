export const REPOSITORY_AGENT_GUIDE = `# Working with RepoAtlas

Run commands from the repository root. After installing this repository's dependencies,
use \`npm exec --no -- repoatlas --help\` or \`pnpm exec repoatlas --help\` to run the local CLI.
If the package is missing, run \`npm install --save-dev @repoatlas/cli\` for npm
or \`pnpm add -Dw @repoatlas/cli\` at a pnpm workspace root.
Prefix the abbreviated commands below with \`npm exec --no -- repoatlas\`. Replace uppercase
placeholders with values from this repository.

## Find the right command

- Open the menu with \`--help\`. Choose a task with
  \`help explore\`, \`help policy\`, \`help verify\`, \`help change\` or \`help setup\`.
- Ask for the exact syntax with \`help tests run\`, \`help plan add-feature\` or a
  command's \`--help\`. Use \`help output\` for ways to read large results.

## Before editing

1. Find the owner, public entry, rules and test targets with
   \`npm exec --no -- repoatlas context PATH\` or \`npm exec --no -- repoatlas context --symbol NAME\`.
   Use \`inspect PATH\` for rule applicability and \`options PATH\` for architecture choices.
2. For execution paths in an indexed repository (\`.codegraph/\`), use
   \`codegraph_explore\` or \`codegraph explore "NAME"\` with the reported symbols.
   If the index or tool is unavailable, use \`rg -n 'NAME'\` and follow the declarations and callers.
3. Find rule IDs with \`npm exec --no -- repoatlas rules --search boundary --limit 5\`.
   Read a rule's requirement, reason and repair with \`inspect-rule ID --format text\`.
   For repository-owned rules, use \`inspect-rule --workspace ID --format text\`.

## Verify the change

1. Run \`npm exec --no -- repoatlas check --since HEAD\` for changes since the current Git commit.
   Use \`check --affected PATH\` for explicit changed paths, \`check --owner WORKSPACE_ID\`
   for one workspace, or \`check\` for all owners. Review the selected scope, fallback,
   execution errors and incomplete evidence alongside findings.
2. If the repository declares a testing system, use \`tests inspect\` to find suite
   and gate IDs. Run \`tests run --suite SUITE_ID\` or \`tests run --gate GATE_ID\` to
   invoke the configured runner and record evidence. Use \`tests verify --gate GATE_ID\` to check it.
   Otherwise, run the repository's own tests.
3. Page through findings with \`check --since HEAD --select /diagnostics --limit 5\`.
   For a base/current comparison, save the same check scope at each revision with
   \`check --output FILE\`. Use new report files outside the work tree, then run
   \`review BEFORE.json AFTER.json\`. Use \`report FILE\` to inspect a saved result.

## Change repository structure

Use \`help plan add-feature\` for an example request. Generate a plan with
\`plan REQUEST.json --save PLAN.json\`, then review it and run \`validate-plan PLAN.json\`
and \`apply PLAN.json --dry-run\`. Run \`apply PLAN.json\` to write an eligible change.
Use \`sync --dry-run\` to preview metadata updates after changing workspaces or tool inputs.
\`init\`, \`seed\`, \`sync\`, \`apply\`, \`recover-plan\` and \`lint --fix\` can write repository files.
\`plan --save\` and \`--output\` explicitly write the requested artifact.
`;
