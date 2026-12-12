import path from "node:path";

/** Suppressed findings cannot establish a clean canonical analysis result. */
export function eslintSuppressionErrors(results, root) {
  return results.flatMap((file) => (file.suppressedMessages ?? []).map((message) => {
    const filename = path.relative(root, path.resolve(root, file.filePath)).split(path.sep).join("/");
    const line = Number.isInteger(message.line) ? `:${message.line}` : "";
    return `ESLint suppressed ${message.ruleId ?? "an unknown rule"} at ${filename}${line}: ${message.message} Review the finding and its explicit configuration; use .monoatlas controls for registered rules. Native suppressions do not establish checked coverage.`;
  }));
}

/** A suppressed finding invalidates observed coverage for its file. */
export function excludeSuppressedEslintEvidence(results, execution, root) {
  const suppressedFiles = new Set(results.filter((file) => file.suppressedMessages?.length)
    .map((file) => path.resolve(root, file.filePath)));
  return execution.map((record) => record.scope?.paths?.some((file) => suppressedFiles.has(path.resolve(root, file)))
    ? { ...record, status: "unknown", scope: { ...record.scope, coverage: "unknown",
      description: `${record.scope.description ?? ""} Native ESLint suppressions prevent a complete finding result for this file.` },
    error: "Native ESLint suppressions prevent complete finding evidence." }
    : record);
}
