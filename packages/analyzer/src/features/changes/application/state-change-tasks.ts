import { createReferenceArchitecture } from "#src/features/architecture/index.js";
import type { Comparison } from "#src/features/changes/application/change-comparison.types.js";
import type { ChangeTask } from "#src/features/changes/domain/change-plan.types.js";

type Locations = readonly { path: string; kind: string }[];

const inside = (parent: string, target: string) => target === parent || target.startsWith(`${parent}/`);
const sourceFile = /\.[cm]?[jt]sx?$/i;

/** Navigation for manual work, derived from roles and observed imports, not seed filenames. */
export function stateChangeTasks(comparison: Comparison): ChangeTask[] {
  const { scope, stateChange, observation, targetContract } = comparison;
  const locations = (["before", "after"] as const).flatMap((phase) => stateChange![phase].map((node) => ({
    phase, path: node.path, kind: node.kind, role: node.role,
    module: node.module, responsibility: node.responsibility,
  })));
  const reference = createReferenceArchitecture({ architecture: targetContract.architecture,
    paths: targetContract.paths, featureName: scope.feature ?? Object.keys(targetContract.architecture.features ?? {})[0] ?? "monoatlas" });
  // Navigate to composition boundaries; optional seed example filenames are not obligations.
  // Actual user-authored composition files are collected from observations below.
  const composition = reference.nodes.filter((node) => node.role === "composition" &&
    node.kind === "directory" && inside(scope.path, node.path)).map((node) => ({
    phase: "after", path: node.path, kind: node.kind, role: node.role,
    module: node.module, responsibility: "composition",
  }));
  const contains = (targets: Locations, file: string) => targets.some((node) => node.kind === "file"
    ? file === node.path : inside(node.path, file));
  const observedSources = observation.entries.filter((entry) => entry.kind === "file" && sourceFile.test(entry.path));
  const consumerLocations = locations.filter((node) => node.responsibility !== "runtime");
  const lifecycleLocations = [...locations.filter((node) => node.responsibility === "runtime"), ...composition];
  const consumers = observation.imports.filter((entry) => entry.target && contains(locations, entry.target))
    .map((entry) => entry.path);
  const filesFor = (targets: Locations, additional: string[] = []) => [...new Set([
    ...observedSources.filter((entry) => contains(targets, entry.path)).map((entry) => entry.path),
    ...additional,
  ])].sort();
  return [
    {
      code: "state-consumers", path: scope.path, automatic: false,
      message: "Update state definitions, named actions, selectors and consumer hooks to the after locations below; before locations describe the existing contract. If an owner has no after location, migrate its consumers before removing its implementation. Inspect each path with matlas inspect <path>. Files are observed review candidates, not an exhaustive runtime dependency graph. Preserve existing state and public contracts; no source files are moved or deleted by this plan.",
      locations: consumerLocations, files: filesFor(consumerLocations, consumers),
    },
    {
      code: "state-lifecycle", path: scope.path, automatic: false,
      message: "Wire each state instance from composition using the selected runtime and binding locations; reconcile retired providers when disabling state. Inspect each path with matlas inspect <path>. Verify shared consumers, isolated instances, reset and unmount behavior with application tests, then run matlas check. This plan preserves existing code and does not generate or connect its runtime.",
      locations: lifecycleLocations, files: filesFor(lifecycleLocations),
    },
  ];
}
