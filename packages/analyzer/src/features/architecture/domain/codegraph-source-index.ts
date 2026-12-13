export const CODEGRAPH_GITIGNORE_PATH = ".gitignore";
export const CODEGRAPH_GITIGNORE_COMMENT = "# Keep source ports and adapters in the CodeGraph index.";

export const CODEGRAPH_SOURCE_INDEX_REQUIREMENTS = Object.freeze([
  { ruleId: "TOOLING-011", target: "outbound-ports", directory: "application/ports/out" },
  { ruleId: "TOOLING-012", target: "outbound-adapters", directory: "infrastructure/adapters/out" },
].map((requirement) => Object.freeze({ ...requirement, pattern: `!**/${requirement.directory}/` })));
export const CODEGRAPH_GITIGNORE_LINES = Object.freeze([
  CODEGRAPH_GITIGNORE_COMMENT,
  ...CODEGRAPH_SOURCE_INDEX_REQUIREMENTS.map(({ pattern }) => pattern),
]);

/** Evaluate the documented opt-ins from the root ignore file. */
export function missingCodeGraphPatterns(content?: string | null): Readonly<{ pattern: `!**/${string}/`; ruleId: string; target: string; directory: string; }>[] {
  const lines = new Set((content ?? "").replace(/^\uFEFF/, "").split(/\r?\n/)
    .map((line) => line.replace(/ +$/, "")));
  return CODEGRAPH_SOURCE_INDEX_REQUIREMENTS.filter(({ pattern }) => !lines.has(pattern));
}
