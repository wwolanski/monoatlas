import { describe, expect, it } from "vitest";

import { getControlCoverage } from "#src/features/inspection/domain/control-coverage.js";
import { resolveRuleApplications } from "#src/features/rules/composition/rule-applications.js";
import { createReferenceArchitecture } from "@monoatlas/analyzer/architecture";

describe("package rule applications", () => {
  it("keeps package-role and feature applications distinct and controls separate from activation", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: {
      extensions: { "backend-integration": true },
      features: { orders: { decisions: { "api-operations": "read-write" } } },
    } });
    const packageRole = { owner: "@acme/domain-kit", packagePath: "packages/domain-kit", path: "packages/domain-kit/src/domain",
      role: "domain", layout: "layered", excludedPaths: [] };
    const model = resolveRuleApplications({ references: [reference], packageRoles: [packageRole], rules: { "BOUNDARY-037": false } });
    const directIo = model.applications.filter(({ ruleId }) => ruleId === "BOUNDARY-037");
    const packageDirectIo = directIo.find(({ target }) => target.owner === packageRole.owner);
    const featureDirectIo = directIo.find(({ scope, owner }) => scope === "feature" && owner === "orders");

    expect(packageDirectIo).toMatchObject({ scope: "repository", owner: "repository", target: { owner: packageRole.owner } });
    expect(featureDirectIo).toMatchObject({ scope: "feature", owner: "orders", target: { owner: "orders" } });
    if (!packageDirectIo || !featureDirectIo) throw new Error("Missing direct IO application");
    expect([packageDirectIo, featureDirectIo].every(({ applicability, controls }) => applicability === "applicable" && controls.enabled === false)).toBe(true);
    expect([packageDirectIo, featureDirectIo].every(({ execution }) => execution.status === "not-run")).toBe(true);
  });

  it("applies package applications to their actual role root and excludes nested package roots from coverage", () => {
    const packageRole = { owner: "@acme/domain-kit", packagePath: "packages/domain-kit", path: "packages/domain-kit/src/domain",
      role: "domain", layout: "layered", excludedPaths: ["packages/domain-kit/src/domain/nested"] };
    const model = resolveRuleApplications({ packageRoles: [packageRole] });
    const application = model.applications.find(({ ruleId }) => ruleId === "BOUNDARY-037");
    const outOfScopeModel = { ...model, applications: model.applications.map((entry) => ({ ...entry, applicability: "out-of-scope" as const })) };
    const definition = { code: "BOUNDARY-011", certainty: "static-approximation", executors: [] };
    const rootCoverage = getControlCoverage({ definitions: [definition], rules: [definition.code], path: packageRole.path, ruleApplications: outOfScopeModel });
    const nestedCoverage = getControlCoverage({ definitions: [definition], rules: [definition.code],
      path: `${packageRole.path}/nested/inner.ts`, ruleApplications: outOfScopeModel });

    expect(application).toMatchObject({ scope: "repository", owner: "repository", applicability: "applicable",
      parameters: { activation: "domain" },
      target: { owner: "@acme/domain-kit", paths: [packageRole.path], selector: { role: ["domain"] }, excludedPaths: packageRole.excludedPaths } });
    expect(rootCoverage.rules[0].status).toBe("out-of-scope");
    expect(nestedCoverage.rules[0].status).toBe("out-of-scope");
  });
});
