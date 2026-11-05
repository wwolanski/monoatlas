import { createReferenceArchitecture } from "#src/domain/architecture/reference.js";

/** Discover owners only. No source parser or extension is loaded for this contract. */
export function ruleApplicationReferences(config) {
  const model = config?.model ?? config;
  if (!Array.isArray(model?.applications)) return [];
  const tooling = model.tooling ?? config.tooling ?? {};
  return model.applications.flatMap((application) => {
    if (!application.architecture?.profile) return [];
    const paths = { source: application.paths?.source, features: application.paths?.units ?? null,
      packages: tooling.paths?.packages ?? null, tests: application.paths?.tests ?? null };
    const base = createReferenceArchitecture({ architecture: application.architecture, paths, featureName: "reference" });
    const owners = new Set((application.units ?? []).map(({ id }) => id));
    const references = owners.size
      ? [...owners].sort().map((featureName) => createReferenceArchitecture({ architecture: application.architecture, paths, featureName }))
      : [{ ...base, moduleRecord: base.moduleRecord.map((module) => module.scope === "feature" ? { ...module, enabled: false } : module),
        nodes: base.nodes.filter((node) => node.owner === "repository") }];
    return references.map((reference) => ({ ...reference, applicationId: application.id, applicationOwner: application.owner }));
  });
}
