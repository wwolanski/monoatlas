export const DEFAULT_PUBLIC_ENTRYPOINTS = Object.freeze([
  "index.ts",
  "index.tsx",
  "index.js",
  "index.jsx",
  "index.mts",
  "index.mjs",
  "index.cts",
  "index.cjs",
]);

export function featurePublicEntryPaths(featurePath: string, entrypoints?: readonly string[]): string[] {
  const entries = entrypoints?.length ? entrypoints : DEFAULT_PUBLIC_ENTRYPOINTS;
  return entries.map((entry) => `${featurePath}/${entry.trim().replaceAll("\\", "/").split("/")
    .filter((segment) => segment && segment !== ".").join("/")}`);
}
