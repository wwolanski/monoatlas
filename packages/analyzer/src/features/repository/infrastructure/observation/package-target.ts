type PackageTarget = { conditions: string[]; reason?: string } &
  ({ status: "resolved"; target: string } | { status: "unknown" | "absent" | "blocked" | "unmatched"; target?: undefined });

// Recognized inactive React targets are skipped; recognizing them does not enable SSR/native profiles.
const knownConditions = new Set(["browser", "node", "import", "require", "types", "default", "node-addons", "module-sync", "react-server", "react-native"]);

function matchKey(mapping: Record<string, unknown>, subpath: string) {
  if (Object.hasOwn(mapping, subpath)) return { value: mapping[subpath], capture: null, key: subpath };
  const matches = Object.keys(mapping).flatMap((key) => {
    const star = key.indexOf("*");
    if (star < 0 || star !== key.lastIndexOf("*")) return [];
    const before = key.slice(0, star);
    const after = key.slice(star + 1);
    if (!subpath.startsWith(before) || !subpath.endsWith(after) || subpath.length < before.length + after.length) return [];
    return [{ key, value: mapping[key], capture: subpath.slice(before.length, subpath.length - after.length || undefined), before: before.length }];
  });
  return matches.sort((a, b) => b.before - a.before || b.key.length - a.key.length)[0] ?? null;
}

function select(value: unknown, conditions: readonly string[], capture: string | null, selected: string[]): PackageTarget {
  if (value === null) return { status: "blocked", conditions: selected };
  if (typeof value === "string") return { status: "resolved", target: capture === null ? value : value.replaceAll("*", capture), conditions: selected };
  if (Array.isArray(value)) return { status: "unknown", reason: "Export/import fallback arrays are outside the R2 recognizer.", conditions: selected };
  if (!value || typeof value !== "object") return { status: "unknown", reason: "Invalid package target.", conditions: selected };
  // Key order is semantic. A custom branch before a selected branch cannot be guessed.
  for (const [condition, target] of Object.entries(value)) {
    if (condition !== "default" && !conditions.includes(condition)) continue;
    if (!knownConditions.has(condition)) return { status: "unknown", reason: `Unrecognized package condition: ${condition}.`, conditions: [...selected, condition] };
    const result = select(target, conditions, capture, [...selected, condition]);
    if (result.status !== "unmatched") return result;
  }
  return { status: "unmatched", conditions: selected };
}

/** Resolve one declared package map without probing another condition after a match. */
export function resolvePackageTarget(mapping: unknown, subpath: string, conditions: readonly string[], { imports = false } = {}): PackageTarget {
  if (mapping === undefined) return { status: "absent", conditions: [] };
  let entry;
  if (mapping !== null && typeof mapping === "object" && !Array.isArray(mapping)) {
    const keys = Object.keys(mapping);
    const subpaths = keys.some((key) => key.startsWith(imports ? "#" : "."));
    if (subpaths && keys.some((key) => !key.startsWith(imports ? "#" : "."))) return { status: "unknown", reason: "Mixed condition and subpath keys.", conditions: [] };
    entry = subpaths ? matchKey(mapping as Record<string, unknown>, subpath) : subpath === "." ? { value: mapping, capture: null } : null;
  } else entry = subpath === "." ? { value: mapping, capture: null } : null;
  if (!entry) return { status: "blocked", reason: `No declared public target for ${subpath}.`, conditions: [] };
  const result = select(entry.value, conditions, entry.capture, []);
  if (result.status === "unmatched") return { ...result, status: "blocked", reason: "No matching package condition." };
  if (result.status === "resolved" && (!imports || result.target.startsWith("."))) {
    if (!result.target.startsWith("./") || result.target.split("/").some((part) => ["..", "node_modules"].includes(part))) {
      return { status: "unknown", reason: "Package target must remain inside its package without traversal or node_modules.", conditions: result.conditions };
    }
  }
  return result;
}
