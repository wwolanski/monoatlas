export function defineMessage({
  code,
  summary,
  reason,
  details = [],
  fix,
  executors,
}) {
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
  };
}
