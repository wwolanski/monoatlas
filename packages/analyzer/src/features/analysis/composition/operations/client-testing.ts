import { inspectTestingPlan } from "#src/features/analysis/infrastructure/checks/client-testing.js";
import { resolveClientTesting, resolvePackageTesting } from "#src/features/architecture/index.js";

type Config = Parameters<typeof inspectTestingPlan>[0];
type PlanOptions = Parameters<typeof inspectTestingPlan>[1];
type Options = (Pick<PlanOptions, "onEvidence"> & { internal?: false }) | (PlanOptions & { internal: true });
type Diagnostic = ReturnType<typeof inspectTestingPlan>[number];

/** Check repository-owned client tests and their declared tooling without executing project code. */
export function checkClientTesting(config: Config = {}, options: Options = {}): Diagnostic[] {
  const { onEvidence } = options;
  const { paths = {}, testing = {} } = config;
  if (options.internal) return inspectTestingPlan(config, options);
  const plans = [];
  if (Object.hasOwn(testing, "client")) plans.push({ plan: resolveClientTesting({ source: paths.source, features: paths.features ?? null, tests: paths.tests }, testing.client), kind: "client application" });
  for (const entry of testing.packages ?? []) plans.push({ plan: resolvePackageTesting(paths, entry), kind: entry.path });
  if (!plans.length) return [];
  const evidence = { layout: new Set<string>(), tooling: new Set<string>() };
  const diagnostics = plans.flatMap(({ plan, kind }) => inspectTestingPlan(config, {
    plan, kind,
    onEvidence: (name, detail) => detail.paths.forEach((item) => evidence[name].add(item)),
  }));
  for (const name of ["layout", "tooling"] as const) {
    if (!evidence[name].size) continue;
    const observedPaths = [...evidence[name]].sort();
    onEvidence?.(name, { paths: observedPaths, coverage: "observed" });
  }
  return diagnostics;
}
