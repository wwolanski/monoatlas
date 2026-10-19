import path from "node:path";

import { createReferenceArchitecture } from "#src/architecture/reference.js";
import { getArchitectureSeedPlan } from "#src/architecture/seed-plan.js";
import { featureForFile } from "#src/repository/module-specifier-resolver.js";

const EMPTY_SELECTION = Object.freeze({ excluded: [], examples: [] });

/** Resolve a source file to a selected base node in the current seed projection. */
export function selectedBaseScaffoldNode(filename, settings = {}) {
  const { root, paths, architecture } = settings;
  if (typeof root !== "string" || !paths || !architecture) return null;

  const absoluteRoot = path.resolve(root);
  const absoluteFile = path.isAbsolute(filename)
    ? path.resolve(filename)
    : path.resolve(absoluteRoot, filename);
  const relative = path.relative(absoluteRoot, absoluteFile).split(path.sep).join("/");
  if (!relative || relative === ".." || relative.startsWith("../") || path.isAbsolute(relative)) return null;

  const feature = featureForFile(absoluteFile, { root: absoluteRoot, paths }, absoluteRoot);
  const selection = settings.scaffolding?.selection ?? settings.selection ?? EMPTY_SELECTION;
  const scopedSelection = Object.fromEntries(Object.entries(selection).map(([group, values]) => [
    group,
    (Array.isArray(values) ? values : []).filter((entry) =>
      entry.owner === "repository" || (feature && entry.owner === feature.name)),
  ]));

  try {
    const reference = createReferenceArchitecture({
      architecture,
      paths,
      featureName: feature?.name ?? "base",
    });
    const node = reference.nodes.find((candidate) => candidate.path === relative);
    if (node?.contentKind !== "base") return null;
    const includeRoots = ["packages", "tests"].filter((role) => paths[role] !== null && paths[role] !== undefined);
    const plan = getArchitectureSeedPlan(reference, { includeRoots, selection: scopedSelection });
    return plan.entries.some((entry) => entry.path === relative) ? node : null;
  } catch {
    // Malformed or uninstantiated feature paths do not name a legal scaffold node.
    return null;
  }
}
