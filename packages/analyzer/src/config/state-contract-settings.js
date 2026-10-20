import path from "node:path";
import { createReferenceArchitecture } from "#src/architecture/reference.js";
import { resolveArchitecturePath } from "#src/architecture/node-inspection.js";
import { architectureDecisionCatalog } from "#src/architecture/decisions.js";
import { featureForFile } from "#src/repository/module-specifier-resolver.js";
import { assertFeatureName } from "#src/architecture/feature-name.js";

/** Supply resolved policies to lint without coupling executors to the designer. */
export function resolveStateFile({ settings, cwd, filename }) {
  const root = path.resolve(cwd, settings.root ?? ".");
  const references = new Map();
  function referenceFor(file) {
    const feature = featureForFile(file, settings, cwd);
    if (!feature) return null;
    try { assertFeatureName(feature.name); }
    catch { return null; } // The structural checker diagnoses invalid inventoried names.
    if (!references.has(feature.name)) references.set(feature.name, createReferenceArchitecture({
      architecture: settings.architecture, paths: settings.paths, featureName: feature.name,
    }));
    return references.get(feature.name);
  }
  function nodeFor(file) {
    const reference = referenceFor(file);
    if (!reference) return null;
    const relative = path.relative(root, file).split(path.sep).join("/");
    return resolveArchitecturePath(reference, relative, "file").node;
  }
  const node = nodeFor(filename);
  return { settings, cwd, filename, node, policy: node?.statePolicy, nodeFor, reference: referenceFor(filename),
    apis: architectureDecisionCatalog.stateApis, engines: architectureDecisionCatalog.stateEngines };
}
