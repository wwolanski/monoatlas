import { declaredPackagePorts } from "#src/features/architecture/domain/package-ports.js";
import { portAdapterSourceFile } from "#src/features/architecture/domain/port-adapter-contract.js";
import { isIgnoredPath } from "#src/features/configuration/domain/ignored-path.js";
import { collectPortAdapterFacts } from "#src/features/repository/infrastructure/adapters/out/port-adapter-facts.js";

export function packagePortFiles(inventory, pkg, tooling) {
  return inventory.files.filter((file) => file.workspaceId === pkg.workspaceId &&
    !file.testOnly && !file.toolingConfig && portAdapterSourceFile(file.path) &&
    (pkg.root === "." || file.path.startsWith(`${pkg.root}/`)) &&
    !isIgnoredPath(file.path, tooling.ignores ?? [])).map(({ path }) => path).sort();
}

/** Use the same source recognizers for analysis and single-owner context queries. */
export function collectPackagePortFacts({ root, settings, reference, files, resolveTypeSpecifier }) {
  const declaration = declaredPackagePorts(reference);
  const { repositoryOwner } = reference;
  if (!files.length) return { ...declaration, status: "unknown",
    unknown: [{ repositoryOwner, reason: "no-owned-package-source-files" }] };
  // Parse only this feature and shared public entries. Privacy still checks incoming
  // edges from every package file in evaluatePackagePortFacts.
  const selected = reference.repositoryScope.feature ? files.filter((file) => reference.nodes.some((node) =>
    file === node.path || node.kind === "directory" && file.startsWith(node.path + "/"))) : files;
  if (!selected.length) return declaration;
  const graph = collectPortAdapterFacts({ root, settings, references: [reference], files: selected, contractFiles: selected, resolveTypeSpecifier });
  const qualify = (item) => ({ ...item, repositoryOwner });
  return { ...graph, boundaries: declaration.boundaries, symbols: graph.symbols.map(qualify),
    bindings: graph.bindings.map(qualify), unknown: graph.unknown.map(qualify) };
}
