/** The preview filters by folder. Shared configuration files can belong to several owners. */
export function seedFileScope({ workspaces }: { workspaces: Readonly<Record<string, { root: string }>> }): { roots: string[]; scopeForPath: (path: string) => string } {
  const roots = Object.values(workspaces).map(({ root }) => root).sort((a, b) => b.length - a.length);
  const scopeForPath = (path: string): string => roots.find((root) => root === "." || path.startsWith(root + "/")) ?? "@root";
  return { roots, scopeForPath };
}
