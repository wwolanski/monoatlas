import type { RepositoryModel } from "#src/features/architecture/index.js";
import { createReferenceArchitecture } from "#src/features/architecture/index.js";

/** Discover client reference owners only; server checks build their own module references. */
export function ruleApplicationReferencesWith(useCreateReferenceArchitecture: typeof createReferenceArchitecture, config: RepositoryModel | {model: RepositoryModel; tooling?: RepositoryModel["tooling"]; root?: string}): (ReturnType<typeof createReferenceArchitecture> & { applicationId: string; applicationOwner: RepositoryModel["applications"][number]["owner"] })[] {
  const model = "model" in config ? config.model : config;
  if (!model?.applications) return [];
  const tooling = model.tooling ?? config.tooling ?? {};
  return model.applications.flatMap((application) => {
    if (application.profile?.id !== "react-client" || !application.architecture?.profile) return [];
    const paths = { source: application.paths?.source, features: application.paths?.units ?? null,
      packages: (tooling.paths as {packages?: string} | undefined)?.packages ?? null, tests: application.paths?.tests ?? null };
    const architecture = application.architecture as NonNullable<Parameters<typeof createReferenceArchitecture>[0]>["architecture"];
    const base = useCreateReferenceArchitecture({ architecture, paths, featureName: "reference" });
    const owners = new Set((application.units ?? []).map(({ id }) => id));
    const references = owners.size
      ? [...owners].sort().map((featureName) => useCreateReferenceArchitecture({ architecture, paths, featureName }))
      : [{ ...base, moduleRecord: base.moduleRecord.map((module) => module.scope === "feature" ? { ...module, enabled: false } : module),
        nodes: base.nodes.filter((node) => node.owner === "repository") }];
    return references.map((reference) => ({ ...reference, applicationId: application.id, applicationOwner: application.owner }));
  });
}

export const ruleApplicationReferences = ruleApplicationReferencesWith.bind(undefined, createReferenceArchitecture);
