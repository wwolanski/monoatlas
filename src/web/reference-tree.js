export function buildReferenceTree(nodes) {
  const roots = [];
  const byPath = new Map(nodes.map((node) => [node.path, { ...node, children: [] }]));
  for (const node of nodes) {
    const entry = byPath.get(node.path);
    const parent = byPath.get(node.path.split("/").slice(0, -1).join("/"));
    if (parent) parent.children.push(entry);
    else roots.push(entry);
  }
  return roots;
}

export function filterReferenceTree(nodes, query) {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return nodes;
  const filterNode = (node) => {
    const children = node.children.map(filterNode).filter(Boolean);
    const matches = [node.path, node.role, node.description, ...node.rules].join(" ").toLocaleLowerCase().includes(needle);
    return matches || children.length ? { ...node, children, matches } : null;
  };
  return nodes.map(filterNode).filter(Boolean);
}
