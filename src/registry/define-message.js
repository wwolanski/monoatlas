export const CHECKER_CERTAINTIES = Object.freeze([
  "deterministic",
  "static-approximation",
  "heuristic",
  "runtime-measurement",
  "external-state",
  "semantic-review",
]);

const CHECKER_CERTAINTY_SET = new Set(CHECKER_CERTAINTIES);
const MESSAGE_SEVERITIES = new Set(["info", "warning", "error"]);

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
    executors: executors ?? [],
    capability,
    certainty,
    provider,
    tags: [...new Set(normalizedTags)],
    defaultSeverity,
  };
}
