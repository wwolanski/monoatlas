import path from "node:path";

import type { ArchitectureInput, PortableScope, ReferenceArchitecturePaths } from "#src/features/architecture/index.js";
import {
  architectureDecisionCatalog, createReferenceArchitecture, resolveArchitecturePath,
  resolvePolicyEffectMetadata,
} from "#src/features/architecture/index.js";
import { assertFeatureName } from "#src/features/architecture/primitives.js";
import type { createResolverContext } from "#src/features/repository/resolver.js";
import { featureForFile } from "#src/features/repository/typescript.js";

export interface StateSettings {
  root?: string;
  alias?: string;
  resolverContext?: ReturnType<typeof createResolverContext>;
  paths?: ReferenceArchitecturePaths;
  architecture?: ArchitectureInput;
  portableScopes?: readonly PortableScope[];
}
type Reference = ReturnType<typeof createReferenceArchitecture>;
type References = Map<string | undefined, Reference>;
function referenceCache(settings: StateSettings, cwd: string): References {
  const contexts = settings.resolverContext?.cache("state-contract-references", () => new WeakMap<StateSettings, Map<string, References>>());
  if (!contexts) return new Map();
  let directories = contexts.get(settings);
  if (!directories) {
    directories = new Map();
    contexts.set(settings, directories);
  }
  if (!directories.has(cwd)) directories.set(cwd, new Map());
  return directories.get(cwd) ?? new Map<string | undefined, Reference>();
}

/** Supply resolved policies to lint without coupling executors to the designer. */
export function resolveStateFile({ settings, cwd, filename }: { settings: StateSettings; cwd: string; filename: string }): {
  settings: StateSettings; cwd: string; filename: string;
  node: ReturnType<typeof resolveArchitecturePath>["node"] | null;
  policy?: NonNullable<ReturnType<typeof resolveArchitecturePath>["node"]>["statePolicy"];
  nodeFor: (file: string) => ReturnType<typeof resolveArchitecturePath>["node"] | null;
  reference?: Reference | null;
  readonly effectMetadata: ReturnType<typeof resolvePolicyEffectMetadata> | null;
  apis: typeof architectureDecisionCatalog.stateApis;
  engines: typeof architectureDecisionCatalog.stateEngines;
} {
  const root = path.resolve(cwd, settings.root ?? ".");
  // Atomic rules share owner contracts within this observation, while distinct
  // flat-config settings and working directories retain their own choices.
  const references = referenceCache(settings, cwd);
  const effectMetadata = settings.resolverContext?.cache("state-policy-effect-metadata", () => new WeakMap<Reference, ReturnType<typeof resolvePolicyEffectMetadata>>());
  function metadataFor(reference: Reference) {
    if (!reference) return null;
    if (!effectMetadata) return resolvePolicyEffectMetadata(architectureDecisionCatalog, [reference]);
    if (!effectMetadata.has(reference)) {
      effectMetadata.set(reference, resolvePolicyEffectMetadata(architectureDecisionCatalog, [reference]));
    }
    return effectMetadata.get(reference)!;
  }
  function referenceFor(file: string) {
    if (settings.portableScopes) {
      const relative = path.relative(root, file).split(path.sep).join("/");
      return settings.portableScopes.find((scope) => scope.root === "." || relative.startsWith(scope.root + "/"))?.reference;
    }
    const feature = featureForFile(file, settings, cwd);
    const name = feature?.name;
    try { if (name) assertFeatureName(name, "Invalid feature name."); }
    catch { return null; } // The structural checker diagnoses invalid inventoried names.
    if (!references.has(name)) references.set(name, createReferenceArchitecture({
      architecture: settings.architecture, paths: settings.paths, ...(name ? { featureName: name } : {}),
    }));
    return references.get(name);
  }
  function nodeFor(file: string) {
    const reference = referenceFor(file);
    if (!reference) return null;
    const relative = path.relative(root, file).split(path.sep).join("/");
    const node = resolveArchitecturePath(reference, relative, "file").node;
    // A repository reference contains a template feature for the designer.
    // Never classify a real file as that synthetic owner.
    return settings.portableScopes || node?.owner === "repository" || featureForFile(file, settings, cwd) ? node : null;
  }
  const node = nodeFor(filename);
  const reference = referenceFor(filename);
  return { settings, cwd, filename, node, policy: node?.statePolicy, nodeFor, reference,
    get effectMetadata() { return reference ? metadataFor(reference) : null; },
    apis: architectureDecisionCatalog.stateApis, engines: architectureDecisionCatalog.stateEngines };
}
