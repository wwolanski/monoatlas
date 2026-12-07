export function clipAnalysisText(text, limit = 360) {
  if (text.length <= limit) return text;
  const cut = limit - 1;
  const endsWithHighSurrogate = text.charCodeAt(cut - 1) >= 0xD800 && text.charCodeAt(cut - 1) <= 0xDBFF;
  return `${text.slice(0, endsWithHighSurrogate ? cut - 1 : cut)}…`;
}

export function writeAnalysisRows({ items, limit, total = items.length, label, pointer, render, write, clip = limit !== Infinity }) {
  let clipped = false;
  for (const item of items.slice(0, limit)) {
    const text = render(item);
    const preview = clip ? clipAnalysisText(text) : text;
    clipped ||= preview !== text;
    write(preview);
  }
  if (total > limit) {
    write(`Showing ${limit} of ${total} ${label}. Use --select ${pointer} to inspect more or --output FILE to save the full report.`);
  } else if (clipped) {
    write(`Some ${label} were shortened. Use --select ${pointer} to inspect them or --output FILE to save the full report.`);
  }
}
