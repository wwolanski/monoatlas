import type { ControlCoverage, RepositoryModelConfig } from "#src/features/architecture/index.js";
import type { InspectionTargetObservation, PackageDirectoriesPort, PathObservation } from "#src/features/inspection/application/ports/out/types/inspection-port.js";

interface InspectionRequest<Model> {
  readonly observed: InspectionTargetObservation;
  readonly model: Model;
  readonly sourceFileFacts?: { readonly testOnly?: boolean; readonly toolingConfig?: boolean };
}

interface InspectionPorts<Model, Reference, Result extends object, CoverageInput> {
  readonly observePackageRoleDirectories?: PackageDirectoriesPort;
  readonly projectModelReference: (config: RepositoryModelConfig, model: Model,
    ownerConfigurationVersion: number | undefined, targetPath: string, sources?: InspectionTargetObservation) => Reference;
  readonly inspectRepositoryModelReference: (reference: Reference, path: string, options: {
    readonly directories: string[] | null;
    readonly sourceFileFacts?: { readonly testOnly?: boolean; readonly toolingConfig?: boolean };
    readonly resolveCoverage?: (input: CoverageInput) => ControlCoverage | null;
  }) => Result;
  readonly resolveCoverage?: (input: CoverageInput & { readonly root: string }) => ControlCoverage | null;
}

/** Inspect the explicit owner model without executing checks or repository code. */
export function inspectRepositoryPath<Model, Reference, Result extends object, CoverageInput extends object>({ observed, model, sourceFileFacts }: InspectionRequest<Model>, {
  observePackageRoleDirectories, projectModelReference, inspectRepositoryModelReference, resolveCoverage,
}: InspectionPorts<Model, Reference, Result, CoverageInput>): Result & Pick<PathObservation, "existence" | "fileSelection" | "selectionLimitations"> & { readonly root: string } {
  const reference = projectModelReference(observed.parsed, model, observed.ownerConfigurationVersion, observed.relativePath, observed);
  return {
    ...inspectRepositoryModelReference(reference, observed.relativePath, {
      directories: observePackageRoleDirectories?.(observed.repositoryRoot, observed.parsed, observed.selection) ?? null,
      sourceFileFacts,
      resolveCoverage: resolveCoverage && ((input) => resolveCoverage({ ...input, root: observed.repositoryRoot,
        discoveryExcluded: observed.fileSelection?.visible === false })),
    }),
    root: observed.repositoryRoot,
    existence: observed.existence,
    fileSelection: observed.fileSelection,
    selectionLimitations: observed.selectionLimitations,
  };
}
