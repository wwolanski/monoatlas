import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import Ajv2020 from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";

import { resolveRuleApplications } from "#src/composition/rule-applications.js";
import { lintMessageRegistry } from "#src/domain/rules/registry/message-registry.js";
import { previewArchitectureDecision } from "@repoatlas/analyzer/architecture";

const repositoryRoot = fileURLToPath(new URL("../../../../..", import.meta.url));
const schemaPath = path.join(repositoryRoot, "packages/analyzer/tests/fixtures/baselines/atomic-rule-model/m1-contract.schema.json");
const contractSchema = JSON.parse(fs.readFileSync(schemaPath, "utf8"));
const ajv = new Ajv2020({ allErrors: true, strict: false });
const validator = (name) => ajv.compile({ $ref: `#/$defs/${name}`, $defs: contractSchema.$defs });
const definitions = Object.values(lintMessageRegistry).flatMap(Object.values);
const sampleDefinition = definitions.find(({ code }) => code === "BOUNDARY-001");
const projectValidationDefinition = definitions.find(({ code }) => code === "TYPECHECK-001");
const applicationModel = resolveRuleApplications({});
const preview = previewArchitectureDecision({
  architecture: { features: { orders: { extensions: { "ui-state": true }, decisions: { "ui-state-selectors": "colocated" } } } },
  featureName: "orders",
  decision: "ui-state-selectors",
  value: "directory",
  rules: { "BOUNDARY-031": { enabled: false } },
});

const idMap = JSON.parse(fs.readFileSync(path.join(repositoryRoot,
  "packages/analyzer/tests/fixtures/baselines/atomic-rule-model/m1-id-map.json"), "utf8"));
const productionIdMigration = JSON.parse(fs.readFileSync(path.join(repositoryRoot,
  "packages/analyzer/src/domain/rules/rule-id-migration.json"), "utf8"));

describe("M1 contract schema", () => {
  it("accepts actual normalized definitions and the composed application model", () => {
    const definitionValidator = validator("ruleDefinition");
    const applicationValidator = validator("ruleApplicationModel");
    expect(definitionValidator(sampleDefinition), definitionValidator.errors?.map((entry) => entry.message).join("; ")).toBe(true);
    expect(definitionValidator(projectValidationDefinition), definitionValidator.errors?.map((entry) => entry.message).join("; ")).toBe(true);
    expect(applicationValidator(applicationModel), applicationValidator.errors?.map((entry) => entry.message).join("; ")).toBe(true);
  });

  it("accepts the complete runtime decision preview envelope", () => {
    const previewValidator = validator("decisionPreview");
    expect(preview).toMatchObject({
      apiVersion: "repoatlas.decision-preview/v1",
      requirements: expect.any(Object),
      validations: expect.any(Object),
      counts: { rules: { controls: expect.any(Number), applications: expect.any(Number) } },
      comparedOwners: expect.arrayContaining(["orders"]),
      execution: { status: "not-run" },
    });
    expect(preview.effects?.changes.length).toBeGreaterThan(0);
    expect(preview.effects.changes[0]).toEqual(expect.objectContaining({
      instanceId: expect.any(String),
      changed: expect.any(Array),
    }));
    expect(previewValidator(preview), previewValidator.errors?.map((entry) => `${entry.instancePath} ${entry.message}`).join("; ")).toBe(true);
  });

  it("validates full candidate observations and rejects malformed application or effect data", () => {
    const previewValidator = validator("decisionPreview");
    expect(preview.candidateModel.applications).toContainEqual(expect.objectContaining({ ruleId: "BOUNDARY-031" }));
    expect(previewValidator({ ...preview, candidateModel: { ...preview.candidateModel, applications: [{ ruleId: "BOUNDARY-031" }] } })).toBe(false);
    expect(previewValidator({ ...preview, candidateModel: { ...preview.candidateModel, effects: [{ definitionId: "ui-state-selectors" }] } })).toBe(false);
    const invalid = previewArchitectureDecision({ architecture: {}, decision: "ui-hooks", value: "directory" });
    expect(invalid.candidateModel).toBeNull();
    expect(previewValidator(invalid)).toBe(true);
  });

  it("matches production retired-ID replacements to the M1 successor projection", () => {
    const expected = {};
    for (const mapping of idMap.mappings) {
      for (const source of mapping.sources) {
        if (source.decision === "preserve-public-id") continue;
        (expected[source.oldId] ??= []).push(mapping.id);
      }
    }
    for (const [oldId, successors] of Object.entries(expected)) {
      expected[oldId] = [...new Set(successors)].sort();
    }
    // The M1 snapshot predates the TEST-006 retirement. Compare it after the
    // explicit successor change so the archived contract itself stays intact.
    for (const successors of Object.values(expected)) {
      for (let index = 0; index < successors.length; index += 1) {
        if (successors[index] === "TEST-006") successors[index] = "TEST-008";
      }
    }
    const testingMigration = { "TEST-006": ["TEST-008"] };
    const historicMigration = Object.fromEntries(Object.entries(productionIdMigration).filter(([oldId]) => oldId !== "TEST-006"));
    expect(Object.fromEntries(Object.entries(historicMigration).sort(([a], [b]) => a.localeCompare(b))))
      .toEqual(Object.fromEntries(Object.entries(expected).sort(([a], [b]) => a.localeCompare(b))));
    expect(Object.fromEntries(Object.entries(productionIdMigration).filter(([oldId]) => oldId === "TEST-006")))
      .toEqual(testingMigration);
  });

  it("restricts project validation to TYPECHECK-001 and rejects incorrect casing", () => {
    const definitionValidator = validator("ruleDefinition");
    const activationValidator = validator("activationSource");
    expect(definitionValidator({ ...sampleDefinition, code: "CUSTOM-VALIDATION", kind: "project-validation" })).toBe(false);
    expect(definitionValidator({ ...projectValidationDefinition, kind: "rule" })).toBe(false);
    expect(definitionValidator({ ...sampleDefinition, subject: "Dependency-Edge" })).toBe(false);
    expect(activationValidator({ ruleId: "BOUNDARY-001", scope: "repository", owner: "repository",
      target: { id: "test-effect", owner: "repository" }, applicability: "Applicable" })).toBe(false);
  });
});
