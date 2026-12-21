import { portAdapterSourceFile } from "#src/features/architecture/contracts.js";
import { declaredPackagePorts } from "#src/features/architecture/index.js";
import type { isIgnoredPath } from "#src/features/configuration/index.js";
import type { CollectorOptions } from "#src/features/repository/infrastructure/observation/port-adapter/collector.types.js";
import type { collectPortAdapterFacts } from "#src/features/repository/infrastructure/observation/port-adapter-facts.js";

type PackageDeclaration = ReturnType<typeof declaredPackagePorts>;
type PackagePortFacts = Omit<PackageDeclaration, "unknown"> & {
  unknown: readonly (PackageDeclaration["unknown"][number] & {
    repositoryOwner?: Parameters<typeof declaredPackagePorts>[0]["repositoryOwner"];
  })[];
} & Partial<Pick<ReturnType<typeof collectPortAdapterFacts>, "contracts" | "compositionEntries">>;

interface PackageFiles { files: readonly { path: string; workspaceId: string; toolingConfig?: boolean; testOnly?: boolean }[] }

export function packagePortFilesWith(useIsIgnoredPath: typeof isIgnoredPath, inventory: PackageFiles, pkg: { root: string; workspaceId: string }, tooling: { ignores?: readonly string[] }): string[] {
  return inventory.files.filter((file) => file.workspaceId === pkg.workspaceId &&
    !file.testOnly && !file.toolingConfig && portAdapterSourceFile(file.path) &&
    (pkg.root === "." || file.path.startsWith(`${pkg.root}/`)) &&
    !useIsIgnoredPath(file.path, tooling.ignores ?? [])).map(({ path }) => path).sort();
}

/** Use the same source recognizers for analysis and single-owner context queries. */
export function collectPackagePortFactsWith(useCollectPortAdapterFacts: typeof collectPortAdapterFacts, { root, settings, semanticPortTypes, reference, files, resolveTypeSpecifier }: CollectorOptions & {
  reference: Parameters<typeof declaredPackagePorts>[0]; files: readonly string[];
}): PackagePortFacts {
  const declaration = declaredPackagePorts(reference);
  const { repositoryOwner } = reference;
  if (!files.length) return { ...declaration, status: "unknown" as const,
    unknown: [{ repositoryOwner, reason: "no-owned-package-source-files" }] };
  // Parse only this feature and shared public entries. Privacy still checks incoming
  // edges from every package file in evaluatePackagePortFacts.
  const selected = reference.repositoryScope.feature ? files.filter((file) => reference.nodes.some((node) =>
    file === node.path || node.kind === "directory" && file.startsWith(node.path + "/"))) : files;
  if (!selected.length) return declaration;
  const graph = useCollectPortAdapterFacts({ root, settings, semanticPortTypes, references: [reference], files: selected, contractFiles: selected, resolveTypeSpecifier });
  const qualify = <T extends object>(item: T) => ({ ...item, repositoryOwner });
  return { ...graph, boundaries: declaration.boundaries, symbols: graph.symbols.map(qualify),
    bindings: graph.bindings.map(qualify), unknown: graph.unknown.map(qualify) };
}
