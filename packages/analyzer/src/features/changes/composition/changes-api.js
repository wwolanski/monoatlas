/** Applying a plan needs the analysis composition for post-write verification. */
export async function applyRepositoryChangePlan(options = {}) {
  const implementation = await import("#src/features/changes/composition/apply-repository-change.js");
  return implementation.applyRepositoryChangePlan(options);
}
