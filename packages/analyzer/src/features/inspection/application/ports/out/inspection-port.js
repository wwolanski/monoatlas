/**
 * Observations requested by repository inspection. Keep runtime dependencies
 * and source parsing in the corresponding outbound adapters.
 * @typedef {{ root: string, target: string }} InspectionRequest
 * @typedef {{ repositoryRoot: string, absoluteTarget: string, relativePath: string, existence: object }} PathObservation
 * @typedef {(input: InspectionRequest) => PathObservation} InspectPathPort
 * @typedef {(input: InspectionRequest) => PathObservation & { directory: string, parsed: object, ownerConfigurationVersion?: number }} InspectTargetPort
 * @typedef {(root: string, config: object) => string[]} PackageDirectoriesPort
 * @typedef {(input: { root: string, target?: string | null, symbol?: string | null, files: object[], resolve: Function, tests?: string[], cache?: object | null, projects?: object | null }) => object} ContextSourcesPort
 */
export {};
