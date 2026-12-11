import { CODEGRAPH_GITIGNORE_PATH, CODEGRAPH_SOURCE_INDEX_REQUIREMENTS } from "#src/domain/architecture/codegraph-source-index.js";
import { withProjectionLimitation } from "#src/domain/rules/registry/architecture-metadata.js";
import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const codeGraphSourceIndexRules = Object.fromEntries(
  CODEGRAPH_SOURCE_INDEX_REQUIREMENTS.map(({ ruleId, pattern, directory, target }) => [ruleId, withProjectionLimitation(defineMessage({
    code: ruleId,
    subject: "project",
    summary: `The root .gitignore must re-include ${directory}/ for CodeGraph.`,
    reason: "CodeGraph excludes directories named out by default, including these source directories.",
    fix: `Add \`${pattern}\` at the end of the repository root .gitignore.`,
    capability: `repository.tooling.codegraph.${target}`,
    certainty: "deterministic",
    provider: "repoatlas",
    tags: ["tooling", "codegraph"],
    defaultSeverity: "warning",
    details: ["Checks for the specified negation as a line in the root .gitignore. Effective ignore precedence and CodeGraph index contents require separate verification."],
    configuration: { inputs: [
      { path: CODEGRAPH_GITIGNORE_PATH, role: "tool-input", description: "Root ignore file containing the CodeGraph opt-in." },
    ] },
    executors: [{
      provider: "repoatlas", integration: "native", rule: "codegraph-source-index",
      file: "src/infrastructure/repository/checks/codegraph-source-index.js",
    }],
  }), "The root ignore file is a repository-wide tooling input independent of application architecture choices.")]),
);
