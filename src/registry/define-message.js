export const CHECKER_CERTAINTIES = Object.freeze([
  "deterministic",
  "static-approximation",
  "heuristic",
  "runtime-measurement",
  "external-state",
  "semantic-review",
]);

export const EXECUTOR_INTEGRATIONS = Object.freeze([
  "core-rule",
  "eslint-plugin",
  "custom-eslint-rule",
  "repository-check",
  "cli",
  "library",
  "native",
]);

const CHECKER_CERTAINTY_SET = new Set(CHECKER_CERTAINTIES);
const EXECUTOR_INTEGRATION_SET = new Set(EXECUTOR_INTEGRATIONS);
const MESSAGE_SEVERITIES = new Set(["info", "warning", "error"]);

function nonEmptyString(value) {
  return typeof value === "string" && value.trim() !== "";
}

function normalizeExecutors(executors = []) {
  if (!Array.isArray(executors)) {
    throw new TypeError("executors must be an array");
  }

  return executors.map((executor, index) => {
    if (!executor || typeof executor !== "object" || Array.isArray(executor)) {
      throw new TypeError(`executors[${index}] must be an object`);
    }
    if (Object.hasOwn(executor, "kind") || Object.hasOwn(executor, "plugin")) {
      throw new TypeError(
        `executors[${index}] must use provider and integration instead of kind or plugin`,
      );
    }
    if (!nonEmptyString(executor.provider)) {
      throw new TypeError(`executors[${index}].provider must be a non-empty string`);
    }
    if (!EXECUTOR_INTEGRATION_SET.has(executor.integration)) {
      throw new TypeError(
        `executors[${index}].integration must be one of: ${EXECUTOR_INTEGRATIONS.join(", ")}`,
      );
    }
    if (!nonEmptyString(executor.rule)) {
      throw new TypeError(`executors[${index}].rule must be a non-empty string`);
    }
    if (executor.file !== undefined && !nonEmptyString(executor.file)) {
      throw new TypeError(`executors[${index}].file must be a non-empty string`);
    }
    return { ...executor };
  });
}

export function defineMessage({
  code,
  summary,
  reason,
  details = [],
  fix,
  executors,
  capability = null,
  certainty = "deterministic",
  provider = null,
  tags,
  defaultSeverity = "error",
}) {
  const normalizedExecutors = normalizeExecutors(executors);

  if (!CHECKER_CERTAINTY_SET.has(certainty)) {
    throw new TypeError(
      `certainty must be one of: ${CHECKER_CERTAINTIES.join(", ")}`,
    );
  }

  if (capability !== null && typeof capability !== "string") {
    throw new TypeError("capability must be a string or null");
  }

  if (provider !== null && typeof provider !== "string") {
    throw new TypeError("provider must be a string or null");
  }

  const executorProviders = [
    ...new Set(normalizedExecutors.map((executor) => executor.provider)),
  ];
  const resolvedProvider =
    provider ?? (executorProviders.length === 1 ? executorProviders[0] : null);
  if (
    provider !== null &&
    executorProviders.length === 1 &&
    provider !== executorProviders[0]
  ) {
    throw new TypeError(
      `provider must match the executor provider "${executorProviders[0]}"`,
    );
  }

  if (tags !== undefined && !Array.isArray(tags)) {
    throw new TypeError("tags must be an array of strings");
  }

  if (!MESSAGE_SEVERITIES.has(defaultSeverity)) {
    throw new TypeError("defaultSeverity must be info, warning, or error");
  }

  const normalizedTags = [
    certainty,
    ...(tags ?? []),
  ];
  if (normalizedTags.some((tag) => typeof tag !== "string" || tag === "")) {
    throw new TypeError("tags must be an array of non-empty strings");
  }

  const normalizedDetails = [...details];
  const lines = [code ? `${code}: ${summary}` : summary];
  if (reason) lines.push(`Reason: ${reason}`);
  lines.push(...normalizedDetails);
  if (fix) lines.push(`Fix: ${fix}`);

  return {
    code: code ?? null,
    summary,
    reason: reason ?? null,
    details: normalizedDetails,
    fix: fix ?? null,
    message: lines.join("\n"),
    executors: normalizedExecutors,
    capability,
    certainty,
    provider: resolvedProvider,
    tags: [...new Set(normalizedTags)],
    defaultSeverity,
  };
}
