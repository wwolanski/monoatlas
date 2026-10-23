const STARTER_REASON = Object.freeze({
  code: "runtime-starter",
  message: "Optional neutral starter source for the selected architecture.",
});

export function starterSourceMetadata() {
  return {
    contentKind: "starter",
    required: false,
    presence: "optional",
    reason: STARTER_REASON,
  };
}

export function exampleSourceMetadata(example, owner = example.owner) {
  return {
    contentKind: "example",
    required: false,
    presence: "optional",
    exampleSet: example.id,
    reason: { code: "selected-example", message: `Explicitly selected the "${example.id}" example set for ${owner}.` },
    provenance: [{ kind: "example", id: example.id, owner, scope: "feature", source: "catalog" }],
  };
}

export function namespaceExampleFilename(filename, exampleId) {
  const slash = filename.lastIndexOf("/");
  const directory = slash === -1 ? "" : filename.slice(0, slash + 1);
  const basename = filename.slice(slash + 1);
  const extension = basename.match(/\.[^.]+$/)?.[0];
  if (!extension) throw new TypeError(`Example source filename needs an extension: ${filename}`);
  const artifact = basename.slice(0, -extension.length);
  return `${directory}_${exampleId}.${artifact}.example${extension}`;
}

export function exampleNodeId(nodeId, exampleId, artifact) {
  return `${nodeId}.example-${exampleId}-${artifact.replaceAll(/[^a-zA-Z0-9-]/g, "-")}`;
}

export function exampleFilePath(node, filename, exampleId) {
  if (!filename && node.exampleSet === exampleId) return node.path;
  const currentPath = filename ? `${node.path}/${filename}` : node.path;
  const basename = currentPath.slice(currentPath.lastIndexOf("/") + 1);
  if (basename.startsWith(`_${exampleId}.`) && basename.includes(".example.")) return currentPath;
  const directory = currentPath.slice(0, currentPath.lastIndexOf("/") + 1);
  return `${directory}${namespaceExampleFilename(basename, exampleId)}`;
}
