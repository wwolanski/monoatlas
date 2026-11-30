export const REPOSITORY_AGENT_GUIDE = `# Working with RepoAtlas

\`repoatlas check\` runs the enabled checks for repository structure, module boundaries
and code quality. With the repository's dependencies installed, the local CLI is
available from the repository root through \`npm exec --no -- repoatlas\` or \`pnpm exec repoatlas\`.

\`\`\`bash
npm exec --no -- repoatlas check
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

\`repoatlas --help\` lists command groups. \`repoatlas COMMAND --help\` shows the
syntax and options for a command.
`;
