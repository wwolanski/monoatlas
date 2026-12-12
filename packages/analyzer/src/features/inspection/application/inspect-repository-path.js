/** Inspect the explicit owner model without executing checks or repository code. */
export function inspectRepositoryPath({ observed, model }, {
  observePackageRoleDirectories, projectModelReference, inspectRepositoryModelReference, resolveCoverage,
}) {
  const reference = projectModelReference(observed.parsed, model, observed.ownerConfigurationVersion, observed.relativePath);
  return {
    ...inspectRepositoryModelReference(reference, observed.relativePath, {
      directories: observePackageRoleDirectories?.(observed.repositoryRoot, observed.parsed) ?? null,
      resolveCoverage: resolveCoverage && ((input) => resolveCoverage({ ...input, root: observed.repositoryRoot })),
    }),
    root: observed.repositoryRoot,
    existence: observed.existence,
  };
}
