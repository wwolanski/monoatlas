export function packageExportAllows(packageEntry: { name: string; manifest: Record<string, unknown> & { exports?: string | Record<string, unknown> | unknown[] | null } }, specifier: string): boolean {
  const subpath = specifier === packageEntry.name
    ? "."
    : `./${specifier.slice(packageEntry.name.length + 1)}`;
  const exports = packageEntry.manifest.exports;
  if (exports === undefined) {
    return subpath === "." && ["main", "module", "types", "typings"].some(
      (key) => typeof packageEntry.manifest[key] === "string",
    );
  }
  if (subpath === "." && (typeof exports === "string" || Array.isArray(exports))) return true;
  if (!exports || typeof exports !== "object" || Array.isArray(exports)) return false;
  const keys = Object.keys(exports);
  if (!keys.some((key) => key.startsWith("."))) return subpath === ".";
  if (Object.hasOwn(exports, subpath)) return exports[subpath] !== null;
  return keys.some((key) => {
    if (!key.includes("*") || exports[key] === null) return false;
    const expression = new RegExp(`^${key.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".+")}$`);
    return expression.test(subpath);
  });
}
