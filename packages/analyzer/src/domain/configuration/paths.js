/** Lexical POSIX paths for configuration values; never consult the host filesystem. */
export function isAbsolutePath(value) {
  return value.startsWith("/");
}

export function normalizePath(value) {
  if (value === "") return ".";
  const absolute = isAbsolutePath(value);
  const trailing = value.endsWith("/");
  const segments = [];
  for (const segment of value.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === ".." && segments.length && segments.at(-1) !== "..") segments.pop();
    else if (segment !== ".." || !absolute) segments.push(segment);
  }
  const normalized = `${absolute ? "/" : ""}${segments.join("/")}` || ".";
  return trailing && normalized !== "/" ? `${normalized}/` : normalized;
}
