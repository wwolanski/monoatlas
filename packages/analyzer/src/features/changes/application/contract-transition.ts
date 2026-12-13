import type { ArchitectureChangeComparison, ArchitectureContractTransition } from "#src/features/architecture/index.js";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type Task = Mutable<ArchitectureContractTransition["tasks"][number]>;
const inside = (parent: string, target: string) => target === parent || target.startsWith(`${parent}/`);

/** The same semantic work accompanies browser comparisons and executable plans. */
export function recordContractTransitionObservation<T extends Pick<ArchitectureChangeComparison, "scope" | "observation" | "portTransition"> & { contractTransition?: Mutable<ArchitectureContractTransition> }>(comparison: T): T {
  if (!comparison.contractTransition) return comparison;
  const { scope, observation, contractTransition } = comparison;
  const tasks: Task[] = [];
  const task = (code: string, message: string, fields: Partial<Task> = {}) => tasks.push({ code, message, automatic: false, ...fields });
  const locations = (["before", "after"] as const).flatMap((phase) => contractTransition[phase].map((entry) => ({ ...entry, phase })));
  const files = observation.entries.filter((entry) => entry.kind === "file" && (contractTransition.id === "global-styles" || inside(scope.path, entry.path))).map((entry) => entry.path).sort();
  contractTransition.preservedFiles = files;
  contractTransition.imports = observation.imports;
  if (comparison.portTransition) {
    const transition = comparison.portTransition;
    const relations = [...new Map([
      ...(transition?.relations?.before?.relations ?? []),
      ...(transition?.relations?.targetAssessment?.relations ?? []),
    ].map((relation) => [`${relation.kind}:${relation.source}:${relation.target}:${relation.location.file}`, relation])).values()];
    if (transition?.direction === "off-to-on") {
      task("define-application-ports", "Identify only the operations consumed by owning adapters and define their application-owned contracts in the target ports boundary. Keep the port framework independent and leave adapter implementations in infrastructure; no empty or mandatory adapter is required.", { path: transition.targetContract.portsDirectory!, files });
      task("review-output-adapters", "Review observed and declared adapter points, name the ports each supported implementation is intended to realize, and preserve their feature ownership. The graph reports declarations and recognized relations, not type compatibility or runtime behavior.", { path: transition.targetContract.adaptersDirectory!, files, relations });
      task("review-technical-integrations", "Keep transport clients, DTOs, serialization, and mapping in their declared technical API or storage boundaries. Move no code automatically and keep technical helpers separate from adapter responsibility.", { path: scope.path, files });
      task("reconcile-port-dependencies", "Update owning adapter imports to target only contracts in this feature's declared ports boundary, then review composition wiring and behavior. This preview does not move files, rewrite imports, or prove adapter implementation.", { path: scope.path, files, relations });
    } else if (transition?.direction === "on-to-off") {
      task("review-lightweight-contracts", "Choose which existing port contracts remain beside their use cases as lightweight injected operations, and update composition wiring to preserve behavior. Disabling the boundary does not delete or move port files.", { path: scope.path, files });
      task("review-adapter-dependencies", "Review every observed infrastructure-to-application import and each recognized implementation relation, then decide how each contract should be organized under the lightweight variant. Disabling this extension does not establish that semantic migration is complete or change the core dependency and I/O requirements.", { path: scope.path, files, relations });
      task("review-technical-integrations", "Keep transport clients, DTOs, serialization, and mapping in their declared technical API or storage boundaries. Disabling ports and adapters does not erase these responsibilities.", { path: scope.path, files });
    } else if (["flat-to-directional", "directional-to-flat"].includes(transition?.direction)) {
      const sourceLayout = transition.direction === "flat-to-directional" ? "flat" : "directional";
      const targetLayout = transition.targetContract.layout;
      task("review-port-adapter-layout", `Review port and adapter source locations for the ${sourceLayout}-to-${targetLayout} layout change. Assign every existing contract and implementation to the correct in or out side, update imports and preserve composition behavior. The plan does not infer file destinations or move files automatically.`, {
        path: scope.path, files, relations,
      });
    } else {
      task("review-ports-transition", "The requested ports-and-adapters setting already matches the resolved target. Review the current ports, adapters, technical integration boundaries, and recognized relations manually; a no-op preview does not verify semantic migration, adapter implementation, or composition wiring.", { path: scope.path, files, relations });
    }
    if (transition?.direction === "off-to-on" && transition.targetContract.layout === "directional") {
      task("review-port-adapter-layout", "Assign every existing port and adapter contract to the correct in or out side for the directional layout, then review imports and composition wiring. The plan does not infer file destinations or move files automatically.", {
        path: scope.path, files, relations,
      });
    }
  } else {
    const reviewFiles = [...new Set([...files, ...observation.imports.map((entry) => entry.path)])].sort();
    task("review-global-style-ownership", "Keep document-wide styles in the declared global entry. Disabling global styles preserves CSS; classify existing declarations and resolve incompatible global effects before completing the change.", { path: scope.path, files: reviewFiles, locations });
    task("reconcile-global-style-imports", "Update the application bootstrap and stylesheet imports for the target contract. Split or merge declarations explicitly, preserving cascade order, layers, assets and visual behavior. Optional fragments are not required files; no existing stylesheet is rewritten or removed.", { path: scope.path, files: reviewFiles, locations });
    task("verify-style-behavior", "Run the repository check and application visual/behavior tests after completing the style work. An unchanged choice or successful mechanical apply does not verify the cascade or rendered result.", { path: scope.path, files: reviewFiles });
  }
  for (const entry of tasks) {
    if (entry.locations) continue;
    entry.locations = locations.filter((location) => entry.code === "review-technical-integrations"
      ? ["backend-integration", "storage"].includes(location.module) : entry.code === "define-application-ports"
        ? location.module === "application" || location.nodeId === "feature.ports-dir" : entry.code === "review-output-adapters"
          ? location.nodeId === "feature.adapters-dir" : true);
  }
  contractTransition.tasks = tasks;
  return comparison;
}
