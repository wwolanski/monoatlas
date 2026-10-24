import path from "node:path";
import { createReferenceArchitecture } from "#src/domain/architecture/reference.js";
import { resolveArchitecturePath } from "#src/domain/architecture/node-inspection.js";
import { architectureDecisionCatalog } from "#src/domain/architecture/decisions.js";
import { featureForFile } from "#src/infrastructure/repository/module-specifier-resolver.js";
import { assertFeatureName } from "#src/domain/architecture/feature-name.js";

/** Supply resolved policies to lint without coupling executors to the designer. */
export function resolveStateFile({ settings, cwd, filename }) {
  const root = path.resolve(cwd, settings.root ?? ".");
  const references = new Map();
  function referenceFor(file) {
    const feature = featureForFile(file, settings, cwd);
    const name = feature?.name;
    try { if (name) assertFeatureName(name); }
    catch { return null; } // The structural checker diagnoses invalid inventoried names.
    if (!references.has(name)) references.set(name, createReferenceArchitecture({
      architecture: settings.architecture, paths: settings.paths, ...(name ? { featureName: name } : {}),
    }));
    return references.get(name);
  }
  function nodeFor(file) {
    const reference = referenceFor(file);
    if (!reference) return null;
    const relative = path.relative(root, file).split(path.sep).join("/");
    const node = resolveArchitecturePath(reference, relative, "file").node;
    // A repository reference contains a template feature for the designer.
    // Never classify a real file as that synthetic owner.
    return node?.owner === "repository" || featureForFile(file, settings, cwd) ? node : null;
  }
  const node = nodeFor(filename);
  return { settings, cwd, filename, node, policy: node?.statePolicy, nodeFor, reference: referenceFor(filename),
    apis: architectureDecisionCatalog.stateApis, engines: architectureDecisionCatalog.stateEngines };
}
