import { clientTestingCatalog, normalizeClientTesting } from "#src/domain/architecture/client-testing.js";
import { assertChangeFields, createMonorepoPlanContext, finishMonorepoPlan } from "#src/application/changes/monorepo-plan.js";

const applicationIdPattern = /^[a-z][a-z0-9-]*$/;
const ownRecord = (value) => value && typeof value === "object" && !Array.isArray(value);

function validateTesting(testing) {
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

function validateRequest(input) {
  if (!ownRecord(input) || !ownRecord(input.change)) throw new TypeError("A configure-tests change request is required.");
  const change = input.change;
  assertChangeFields(change, ["kind", "scope", "testing"]);
  if (change.kind !== "configure-tests") throw new TypeError("configure-tests is the only supported monorepo testing change.");
  assertChangeFields(change.scope, ["kind", "application"]);
  if (change.scope.kind !== "application" || typeof change.scope.application !== "string" ||
      !applicationIdPattern.test(change.scope.application)) {
    throw new TypeError("scope must identify an application with a normalized application ID.");
  }
  validateTesting(change.testing);
  return change;
}

/** Plan an explicit v2 application testing contract without generating runner code or dependencies. */
export function planMonorepoTesting(input = {}, operations) {
  const change = validateRequest(input);
  const context = createMonorepoPlanContext({ root: input.root, change }, operations);
  const application = context.config.model.applications.find((entry) => entry.id === change.scope.application);
  if (!application) {
    context.block("application-unknown", `applications.${change.scope.application}`,
      "Choose an application declared in the explicit repository configuration.");
    return finishMonorepoPlan(context, {
      change,
      scope: { kind: "application", application: change.scope.application, module: "tests", path: "" },
      summary: { kind: "configure-tests", application: change.scope.application, testing: structuredClone(change.testing) },
    });
  }

  context.target.applications[application.id].testing = structuredClone(change.testing);
  const testPath = application.paths.tests ?? application.root;
  const scope = { kind: "application", application: application.id, module: "tests", path: testPath };
  context.task("wire-test-runner", application.root,
    "Integrate the declared test runner with the application scripts and configuration, and migrate the existing tests as needed. Runner implementation and dependency installation remain explicit work.");
  context.task("verify-test-behavior", testPath,
    "Run the application test suite and review positive and negative cases to confirm the declared test contract preserves intended behavior.");

  return finishMonorepoPlan(context, {
    change,
    scope,
    impact: { owners: [application.id] },
    summary: { kind: "configure-tests", application: application.id, testing: structuredClone(change.testing) },
  });
}
