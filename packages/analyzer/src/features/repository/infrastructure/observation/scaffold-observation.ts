import path from "node:path";

import { createReferenceArchitecture } from "#src/features/architecture/index.js";
import type { featureForFile } from "#src/features/repository/infrastructure/observation/module-specifier-resolver.js";

/** Recognize declared neutral templates independently of generation preferences.
 * Callers must verify comment-only content before reporting awaiting implementation.
 */
export function declaredScaffoldNodeWith(useFeatureForFile: typeof featureForFile, filename: string, settings: NonNullable<Parameters<typeof createReferenceArchitecture>[0]> & { root?: string } = {}): ReturnType<typeof createReferenceArchitecture>["nodes"][number] | null | undefined {
  const { root, paths, architecture } = settings;
  if (typeof root !== "string" || !paths || !architecture) return null;

  const absoluteRoot = path.resolve(root);
  const absoluteFile = path.isAbsolute(filename)
    ? path.resolve(filename)
    : path.resolve(absoluteRoot, filename);
  const relative = path.relative(absoluteRoot, absoluteFile).split(path.sep).join("/");
  if (!relative || relative === ".." || relative.startsWith("../") || path.isAbsolute(relative)) return null;

  const feature = useFeatureForFile(absoluteFile, { root: absoluteRoot, paths }, absoluteRoot);

  try {
    const owners = feature ? [feature.name] : ["base", ...Object.keys(architecture.features ?? {})];
    for (const featureName of owners) {
      const reference = createReferenceArchitecture({ architecture, paths, featureName });
      const node = reference.nodes.find((candidate) => candidate.path === relative);
      if (["base", "starter"].includes(node?.contentKind ?? "")) return node;
    }
    return null;
  } catch {
    // Malformed or uninstantiated feature paths do not name a legal scaffold node.
    return null;
  }
}
