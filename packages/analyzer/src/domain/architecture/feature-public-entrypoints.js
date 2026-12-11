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

export function featurePublicEntryPaths(featurePath, entrypoints) {
  const entries = entrypoints?.length ? entrypoints : DEFAULT_PUBLIC_ENTRYPOINTS;
  return entries.map((entry) => `${featurePath}/${entry.trim().replaceAll("\\", "/").split("/")
    .filter((segment) => segment && segment !== ".").join("/")}`);
}
