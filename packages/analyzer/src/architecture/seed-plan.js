/** Select the minimal architecture without activating optional parents for their children. */
export function getArchitectureSeedPlan(reference, { includeRoots = [] } = {}) {
  if (includeRoots.some((role) => !["packages", "tests"].includes(role))) {
    throw new TypeError("Seed includeRoots only accepts packages and tests");
  }
  const nodes = reference.nodes.filter((node) => !node.template && node.presence !== "illustrative");
  const byPath = new Map(reference.nodes.map((node) => [node.path, node]));
  const selected = new Set();
  const entries = [];
  const ordered = [...nodes].sort((left, right) =>
    left.path.split("/").length - right.path.split("/").length || left.path.localeCompare(right.path),
  );
  for (const node of ordered) {
    const parent = node.path.slice(0, node.path.lastIndexOf("/"));
    if (byPath.has(parent) && !selected.has(parent)) continue;
    const explicitRoot = includeRoots.includes(node.role);
    if (node.role !== "feature" && !explicitRoot && !node.required) continue;
    const origin = node.provenance?.findLast((entry) => entry.kind !== "blueprint");
    const reason = node.role === "feature"
      ? { code: "selected-feature", message: "The explicitly selected feature needs its public boundary." }
      : explicitRoot
        ? { code: "selected-root", message: `Explicitly selected ${node.role} root for this new repository.` }
      : node.requirement === "feature-entrypoint"
        ? { code: "feature-entrypoint", message: "Default public entrypoint for the ARCH-007 alternatives." }
        : origin
          ? { code: "active-responsibility", message: `Selected ${origin.kind} "${origin.id}"${origin.value === undefined ? "" : ` = ${origin.value}`} requires this ${node.kind}. ${node.description}` }
          : { code: node.kind === "file" ? "required-file" : "required-boundary", message: `Required by the architecture inside its active parent. ${node.description}` };
    selected.add(node.path);
    entries.push({ path: node.path, kind: node.kind, reason, provenance: node.provenance ?? [] });
  }
  return { apiVersion: "repoatlas.architecture-seed/v1", entries };
}
