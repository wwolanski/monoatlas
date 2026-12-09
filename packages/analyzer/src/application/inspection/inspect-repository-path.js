/** Inspect the explicit owner model without executing checks or repository code. */
export function inspectRepositoryPath({ root, target }, {
  observeInspectionTarget, observePackageRoleDirectories, inspectRepositoryModelPath, resolveRepositoryConfig, resolveCoverage,
}) {
  const observed = observeInspectionTarget({ root, target });
  resolveRepositoryConfig(observed.parsed, observed.directory);
  return {
    ...inspectRepositoryModelPath(observed.parsed, observed.relativePath, {
      ...(observed.ownerConfigurationVersion === undefined ? {} : { ownerConfigurationVersion: observed.ownerConfigurationVersion }),
      directories: observePackageRoleDirectories?.(observed.repositoryRoot, observed.parsed) ?? null,
      resolveCoverage: resolveCoverage && ((input) => resolveCoverage({ ...input, root: observed.repositoryRoot })),
    }),
    root: observed.repositoryRoot,
    existence: observed.existence,
  };
}
