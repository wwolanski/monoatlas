import path from "node:path";

import { architectureDecisionCatalog } from "#src/features/architecture/domain/decisions.js";
import { assertFeatureName } from "#src/features/architecture/domain/feature-name.js";
import { resolveArchitecturePath } from "#src/features/architecture/domain/node-inspection.js";
import { resolvePolicyEffectMetadata } from "#src/features/architecture/domain/policy-effect-metadata.js";
import { createReferenceArchitecture } from "#src/features/architecture/domain/reference.js";
import { featureForFile } from "#src/features/repository/infrastructure/adapters/out/module-specifier-resolver.js";

function referenceCache(settings, cwd) {
  const contexts = settings.resolverContext?.cache("state-contract-references", () => new WeakMap());
  if (!contexts) return new Map();
  let directories = contexts.get(settings);
  if (!directories) {
    directories = new Map();
    contexts.set(settings, directories);
  }
  if (!directories.has(cwd)) directories.set(cwd, new Map());
  return directories.get(cwd);
}

/** Supply resolved policies to lint without coupling executors to the designer. */
export function resolveStateFile({ settings, cwd, filename }) {
  const root = path.resolve(cwd, settings.root ?? ".");
  // Atomic rules share owner contracts within this observation, while distinct
  // flat-config settings and working directories retain their own choices.
  const references = referenceCache(settings, cwd);
  const effectMetadata = settings.resolverContext?.cache("state-policy-effect-metadata", () => new WeakMap());
  function metadataFor(reference) {
    if (!reference) return null;
    if (!effectMetadata) return resolvePolicyEffectMetadata(architectureDecisionCatalog, [reference]);
    if (!effectMetadata.has(reference)) {
      effectMetadata.set(reference, resolvePolicyEffectMetadata(architectureDecisionCatalog, [reference]));
    }
    return effectMetadata.get(reference);
  }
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
  const reference = referenceFor(filename);
  return { settings, cwd, filename, node, policy: node?.statePolicy, nodeFor, reference,
    get effectMetadata() { return reference ? metadataFor(reference) : null; },
    apis: architectureDecisionCatalog.stateApis, engines: architectureDecisionCatalog.stateEngines };
}
