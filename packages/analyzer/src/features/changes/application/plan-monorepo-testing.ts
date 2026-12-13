import { clientTestingCatalog, normalizeClientTesting } from "#src/features/architecture/index.js";
import {
  assertChangeFields, createMonorepoPlanContext, finishMonorepoPlan,
} from "#src/features/changes/application/monorepo-plan.js";
import { planClientTesting } from "#src/features/changes/application/plan-client-testing.js";
import type {
  ChangeInput, PathState, PlanningServices, RepositoryDraft,
} from "#src/features/changes/application/planning-services.types.js";
import type { ChangePlan } from "#src/features/changes/domain/change-plan.types.js";
import { createClientAnalysisContext } from "#src/features/configuration/index.js";

type TestingChange = { kind: string; scope: { kind: string; applicationId: string }; testing: RepositoryDraft["applications"][string]["testing"] };

const applicationIdPattern = /^[a-z][a-z0-9-]*$/;
const ownRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

function validateTesting(testing: unknown) {
  if (testing === null) return;
  if (!ownRecord(testing)) throw new TypeError("testing must be a complete client or node-test declaration, or null.");

  if (testing.runner === "node-test") {
    assertChangeFields(testing, ["runner", "environment", "files"]);
    if (testing.environment !== "node" || !Array.isArray(testing.files) || !testing.files.length ||
        testing.files.some((file) => typeof file !== "string" || file.length === 0) || new Set(testing.files).size !== testing.files.length) {
      throw new TypeError("node-test testing requires environment node and a non-empty list of unique file paths.");
    }
    return;
  }

  const fields = Object.keys(clientTestingCatalog.options);
  assertChangeFields(testing, fields);
  normalizeClientTesting(testing, "testing");
}

function validateRequest(input: ChangeInput) {
  if (!ownRecord(input) || !ownRecord(input.change)) throw new TypeError("A configure-tests change request is required.");
  const change = input.change as TestingChange;
  assertChangeFields(change, ["kind", "scope", "testing"]);
  if (change.kind !== "configure-tests") throw new TypeError("configure-tests is the only supported monorepo testing change.");
  assertChangeFields(change.scope, ["kind", "applicationId"]);
  if (change.scope.kind !== "application" || typeof change.scope.applicationId !== "string" ||
      !applicationIdPattern.test(change.scope.applicationId)) {
    throw new TypeError('scope must be { kind: "application", applicationId: "<normalized application id>" }.');
  }
  validateTesting(change.testing);
  return change;
}

/** Plan an application testing contract without generating runner code or dependencies. */
export function planMonorepoTesting(input: ChangeInput, operations: PlanningServices): ChangePlan {
  const change = validateRequest(input);
  const context = createMonorepoPlanContext({ root: input.root, change }, operations);
  const application = context.config.model.applications.find((entry) => entry.id === change.scope.applicationId);
  if (!application) {
    context.block("application-unknown", `applications.${change.scope.applicationId}`,
      "Choose an application declared in the explicit repository configuration.");
    return finishMonorepoPlan(context, {
      change,
      scope: { kind: "application", application: change.scope.applicationId, module: "tests", path: "" },
      summary: { kind: "configure-tests", application: change.scope.applicationId, testing: structuredClone(change.testing) },
    });
  }

  context.target.applications[application.id].testing = structuredClone(change.testing);
  const testPath = application.paths.tests ?? application.root;
  const scope = { kind: "application", application: application.id, module: "tests", path: testPath };
  const work = { operations: context.operations, tasks: context.tasks, blockers: context.blockers };
  let clientTesting;
  if (change.testing && change.testing.runner === "vitest") {
    const tooling = context.config.model.tooling as RepositoryDraft["tooling"];
    const config = createClientAnalysisContext({
      architecture: application.architecture,
      paths: {
        source: application.paths.source,
        features: application.paths.units,
        packages: tooling.paths.packages,
        tests: application.paths.tests,
        tsconfig: tooling.typescript.lintProject ?? tooling.typescript.projects[0] ?? `${application.root}/tsconfig.json`,
      },
      alias: tooling.alias,
      ignores: tooling.ignores,
      typescript: tooling.typescript,
      typeLocality: tooling.typeLocality,
      testing: (application.testing ?? tooling.testing?.client) as object,
      tools: tooling.tools,
      rules: { ...tooling.rules, ...application.rules },
      scaffolding: application.scaffolding as { version: number } | null ?? { version: 1 },
    }, context.root);
    const proposed = {
      ...config,
      applications: { [application.id]: { kind: "react-client" as const, root: application.root, testing: change.testing } },
      testing: { ...config.testing, client: change.testing },
    };
    const comparison = {
      change: { ...change, scope: { kind: "application", applicationId: application.id } },
      observation: { entries: [] as PathState[], imports: [], limitations: [], consumers: [], verification: { commands: [] } },
    };
    clientTesting = planClientTesting({ root: context.root, config, proposed, comparison, work, operations });
    for (const entry of comparison.observation.entries) context.observed.set(entry.path, entry);
  } else {
    context.task("wire-test-runner", application.root,
      "Integrate the declared test runner with the application scripts and configuration, and migrate the existing tests as needed. Runner implementation and dependency installation remain explicit work.");
    context.task("verify-test-behavior", testPath,
      "Run the application test suite and review positive and negative cases to confirm the declared test contract preserves intended behavior.");
  }

  return finishMonorepoPlan(context, {
    change,
    scope,
    impact: { owners: [application.id] },
    summary: { kind: "configure-tests", application: application.id, testing: structuredClone(change.testing) },
    clientTesting,
  });
}
