import { withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";
import { suppressionJustification } from "#src/features/rules/domain/registry/operation-contracts.js";
import { fileLines } from "#src/features/rules/domain/registry/quality/file-lines.js";
import { noControlRegex } from "#src/features/rules/domain/registry/quality/no-control-regex.js";
import { sourceLintRule } from "#src/features/rules/domain/registry/source-lint.js";

// All four native options are unsigned 32-bit integers. Reject overflow before
// an invalid override prevents Oxlint from checking the entire batch.
const max = (value: number) => ({
  type: "integer", minimum: 1, maximum: 4_294_967_295, default: value, description: "Inclusive review threshold.",
});
const toggle = (description: string) => ({ type: "boolean", default: true, description });

export const qualityMessages = {
  complexity: sourceLintRule({
    code: "QUALITY-010", rule: "eslint/complexity", parameters: { max: max(50) },
    summary: "Review cyclomatic complexity. Which decisions are independent?",
    reason: "Branching increases the number of paths that need coverage.",
    fix: "Check branch coverage before extracting independent decisions into named functions.",
    limit: "Counts static control-flow decisions per function. The count alone does not establish a design defect.",
  }),
  functionLines: sourceLintRule({
    code: "QUALITY-011", rule: "eslint/max-lines-per-function",
    parameters: { max: max(200), skipComments: toggle("Exclude comment-only lines."), skipBlankLines: toggle("Exclude blank lines.") },
    summary: "Review function length. Are there separate stages with their own inputs and effects?",
    reason: "Long functions can obscure the sequence of operations.",
    fix: "Review independent stages and large data declarations separately. Start with a private helper in the same file when a stage has a clear contract. Keep cohesive code together.",
    limit: "Counts source lines within a recognized function using the configured exclusions.",
  }),
  blockDepth: sourceLintRule({
    code: "QUALITY-012", rule: "eslint/max-depth", parameters: { max: max(5) },
    summary: "Review nesting depth. Could an early exit clarify this branch?",
    reason: "Deep nesting can hide the conditions under which an operation runs.",
    fix: "Consider a guard clause and preserve resource cleanup on every exit path.",
    limit: "Counts recognized nested blocks within a function or program, independently of total branch count.",
  }),
  dependencies: sourceLintRule({
    code: "QUALITY-013", rule: "import/max-dependencies",
    parameters: { max: max(20), ignoreTypeImports: toggle("Ignore type-only imports, including inline type specifiers.") },
    summary: "Review the number of imported modules. Which dependencies serve unrelated responsibilities?",
    reason: "Many dependencies can signal coupling, but registries and composition often need broad imports.",
    fix: "Check the file role and separate unrelated responsibilities. Keep direct imports within the same feature and use public entries across features. Avoid adding a re-export file just to reduce the count.",
    limit: "Counts distinct imported module specifiers with bindings. Side-effect-only imports and re-exports are excluded.",
  }),
  preserveCause: sourceLintRule({
    code: "QUALITY-004", rule: "eslint/preserve-caught-error",
    summary: "Preserve the caught error when wrapping it.",
    reason: "Replacing the error loses the cause needed to trace the failure.",
    fix: "Pass the caught error as cause where ErrorOptions is supported. If the catch would only rethrow, remove it and keep any finally cleanup. Keep causes private.",
    limit: "Recognizes standard error constructors in catch blocks. Custom error protocols and runtime support for ErrorOptions need separate review.",
  }),
  missingThrow: sourceLintRule({
    code: "QUALITY-005", rule: "oxc/missing-throw",
    summary: "An error object is constructed and discarded.",
    reason: "Execution may continue after an invalid operation.",
    fix: "Throw the error if execution must stop. When wrapping a caught error, preserve its cause (QUALITY-004). Return an error value only if the contract expects one.",
    limit: "Only standalone expressions with recognized constructors are detected. Custom constructors can escape this check.",
  }),
  callbackReturn: sourceLintRule({
    code: "QUALITY-006", rule: "eslint/array-callback-return",
    summary: "Return a value on every path of an array transformation callback.",
    reason: "Falling through may introduce undefined into the result.",
    fix: "Return a value on each path or filter first. For effects, use a loop. Await async work in sequence or await Promise.all over mapped promises when independent. Async forEach callbacks lose rejections (TYPESCRIPT-007).",
    limit: "Matches recognized method names without proving that the receiver is an array.",
  }),
  fetchOptions: sourceLintRule({
    code: "QUALITY-007", rule: "unicorn/no-invalid-fetch-options",
    summary: "Omit the request body for GET and HEAD.",
    reason: "Fetch can reject this request before sending it.",
    fix: "Remove the body. Put only public query parameters allowed by the API in the URL. Keep credentials and sensitive data out of it.",
    limit: "Checks literal options on recognized fetch and Request calls with no local binding. Dynamic options and custom HTTP clients are outside scope.",
  }),
  listenerReference: sourceLintRule({
    code: "QUALITY-008", rule: "unicorn/no-invalid-remove-event-listener",
    summary: "Remove a listener with its original function reference.",
    reason: "A newly created callback leaves the subscribed function active.",
    fix: "Retain the registered handler and pass it with the same capture mode when removing the listener.",
    limit: "Recognizes fresh functions in removeEventListener calls. It cannot prove complete subscription cleanup.",
  }),
  sharedFill: sourceLintRule({
    code: "QUALITY-009", rule: "unicorn/no-array-fill-with-reference-type",
    summary: "Review reference sharing in array fill.",
    reason: "Mutating one element can change every element initialized with the same object.",
    fix: "For independent values, allocate an object for each element with Array.from and a factory.",
    limit: "Recognizes reference expressions passed to fill. Intentional sharing needs review.",
  }),
  suppressionJustification,
  fileLines: withConfigurationInputs(fileLines, [
    {
      path: "ignores",
      role: "exclusion",
      description: "Repository-wide glob patterns skipped during file traversal.",
    },
  ]),
  noControlRegex,
};
