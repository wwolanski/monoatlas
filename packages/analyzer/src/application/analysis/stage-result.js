/**
 * An adapter owns tool translation and scope facts. Application only aggregates.
 * Unknown scope must remain unknown even when an invocation completed.
 *
 * @typedef {object} StageResult
 * @property {Array<object>} diagnostics Normalized diagnostics, counted once.
 * @property {Array<{stage: string, message: string}>} errors Execution failures.
 * @property {Array<object>} execution Execution records, separate from findings.
 * @property {Array<object>} [scaffoldFiles] Comment-only generated files.
 * @property {Array<object>} [results] Lint subprocess results for the public API.
 */

/** Empty result for a selected stage which performed no checks. @returns {StageResult} */
export function emptyStageResult() {
  return { diagnostics: [], errors: [], execution: [] };
}
