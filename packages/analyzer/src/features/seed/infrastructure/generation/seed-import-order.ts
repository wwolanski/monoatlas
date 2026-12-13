const pathGroupRank = (specifier: string) => {
  if (specifier.startsWith("@/platform/")) return 2;
  if (specifier.startsWith("@/store/")) return 4;
  if (specifier.startsWith("@/domain/") || specifier.startsWith("@/runtime/")) return 5;
  if (specifier.startsWith("@/features/")) return 6;
  if (specifier.startsWith("@/lib/")) return 7;
  if (specifier.startsWith("@/components/ui/")) return 8;
  return null;
};

const importRank = (specifier: string) => {
  if (specifier.startsWith("node:")) return 0;
  if (pathGroupRank(specifier) === 2) return 2;
  if (specifier.startsWith("@/")) return pathGroupRank(specifier) ?? 3;
  if (specifier.startsWith(".")) return 9;
  return 1;
};

const lexical = (left: string, right: string) => {
  const leftKey = left.toLowerCase();
  const rightKey = right.toLowerCase();
  return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
};

function render(entries: readonly (readonly string[])[], grouped = false) {
  const ordered = entries.slice().sort(([left], [right]) =>
    (grouped ? importRank(left) - importRank(right) : 0) || lexical(left, right));
  return ordered.reduce((result, [specifier, statement], index) => {
    const separator = index === 0 ? "" : grouped && importRank(ordered[index - 1][0]) !== importRank(specifier) ? "\n\n" : "\n";
    return `${result}${separator}${statement}`;
  }, "");
}

/** Match the import-x/order pathGroups that place aliases inside the internal group. */
export function renderSeedImportBlock(values: readonly (readonly string[])[] = [], types: readonly (readonly string[])[] = []): string {
  const groupedTypes = types.filter(([specifier]) => pathGroupRank(specifier) !== null);
  const typeGroup = types.filter(([specifier]) => pathGroupRank(specifier) === null);
  const valueImports = render([...values, ...groupedTypes], true);
  const typeImports = render(typeGroup);
  return [valueImports, typeImports].filter(Boolean).join("\n\n");
}

/** Sort application entrypoint imports using the same internal path-group order. */
export function renderSeedModuleImports(statements: readonly string[]): string {
  const entries = [...new Set(statements)].map((statement) => {
    const specifier = statement.match(/(?:from|import) "([^"]+)";/)?.[1];
    if (!specifier) throw new TypeError("Generated application imports must name a module specifier.");
    return [specifier, statement];
  });
  return render(entries, true);
}
