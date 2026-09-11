export function defineMessage({
  code,
  summary,
  reason,
  details = [],
  fix,
  executors,
}) {
  const lines = [code ? `${code}: ${summary}` : summary];
  if (reason) lines.push(`Reason: ${reason}`);
  lines.push(...details);
  if (fix) lines.push(`Fix: ${fix}`);

  return {
    code: code ?? null,
    message: lines.join("\n"),
    executors,
  };
}
