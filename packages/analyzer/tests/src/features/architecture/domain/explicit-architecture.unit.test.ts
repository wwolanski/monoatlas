import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";

import {
  type ArchitectureInput,
  architectureConfigSchema,
  architectureDecisionCatalog,
  createReferenceArchitecture,
  materializeArchitecture,
  validateExplicitArchitecture,
} from "@monoatlas/analyzer/architecture";

const featureNames = ["orders", "billing"];
const paths = { source: "src", features: "src/features", packages: null, tests: null };
const projection = (architecture: NonNullable<Parameters<typeof createReferenceArchitecture>[0]>["architecture"], featureName: string) => createReferenceArchitecture({ architecture, paths, featureName }).nodes
  .map(({ path, role, module, stateRole }) => ({ path, role, module, stateRole }));

describe("explicit persisted architecture", () => {
  it("materializes every choice and validates the result without filling omissions", () => {
    const input = { version: 2 as const, extensions: { "backend-integration": true },
      decisions: { "api-operations": "read-write", "api-contracts": "dto" },
      features: { orders: { extensions: { "backend-integration": true }, presets: {} } } };
    const complete = materializeArchitecture(input, { featureNames })!;
    expect(Object.keys(complete.decisions).sort()).toEqual(Object.keys(architectureDecisionCatalog.decisions).sort());
    expect(Object.keys(complete.extensions).sort()).toEqual(Object.keys(architectureDecisionCatalog.extensions).sort());
    expect(Object.keys(complete.features).sort()).toEqual([...featureNames].sort());
    for (const feature of Object.values(complete.features)) {
      expect(Object.keys(feature.decisions).sort()).toEqual([...architectureDecisionCatalog.blueprints[complete.blueprint].featureOverrides].sort());
      expect(Object.keys(feature.extensions).sort()).toEqual([...architectureDecisionCatalog.blueprints[complete.blueprint].extensionOverrides].sort());
      expect(feature.presets).toEqual({});
    }
    expect(validateExplicitArchitecture(complete, { featureNames })).toEqual([]);
  });

  it("preserves an explicitly disabled architecture as null", () => {
    expect(materializeArchitecture(null)).toBeNull();
    expect(validateExplicitArchitecture(null)).toEqual([]);
    expect(validateExplicitArchitecture(undefined)).not.toEqual([]);
  });

  it("preserves generated structure when draft selections are materialized", () => {
    const input = { version: 2 as const, extensions: { "backend-integration": true },
      decisions: { "api-operations": "read-write", "api-contracts": "dto" },
      features: { orders: { extensions: { "backend-integration": true }, decisions: { "api-operations": "flat" } } } };
    const complete = materializeArchitecture(input, { featureNames })!;
    for (const name of featureNames) expect(projection(complete as ArchitectureInput, name)).toEqual(projection(input, name));
  });

  it("keeps disabled extensions explicit and marks their decisions inactive with null", () => {
    const complete = materializeArchitecture({ version: 2 }, { featureNames: ["orders"] })!;
    expect(complete.extensions["backend-integration"]).toBe(false);
    expect(complete.decisions["api-operations"]).toBeNull();
    expect(complete.features.orders.decisions["api-operations"]).toBeNull();
    expect(validateExplicitArchitecture(complete, { featureNames: ["orders"] })).toEqual([]);
  });

  it("reports omitted structural and choice declarations", () => {
    const issues = validateExplicitArchitecture({ version: 2 }, { featureNames: ["orders"] });
    expect(issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "architecture.profile", code: "required" }),
      expect.objectContaining({ field: "architecture.layers.domain", code: "required" }),
      expect.objectContaining({ field: "architecture.decisions.use-case-organization", code: "required" }),
      expect.objectContaining({ field: "architecture.extensions.backend-integration", code: "required" }),
      expect.objectContaining({ field: "architecture.features.orders", code: "required" }),
    ]));
  });

  it("rejects null for active decisions while accepting explicit inactive null choices", () => {
    const complete = materializeArchitecture({ version: 2 as const, extensions: { "backend-integration": true } }, { featureNames: ["orders"] })!;
    Object.assign(complete.decisions, { "api-operations": null });
    expect(validateExplicitArchitecture(complete, { featureNames: ["orders"] }))
      .toEqual(expect.arrayContaining([expect.objectContaining({ field: "architecture.decisions.api-operations", code: "active-null" })]));
    Object.assign(complete.decisions, { "api-operations": "flat" });
    expect(validateExplicitArchitecture(complete, { featureNames: ["orders"] })).toEqual([]);
  });

  it("requires every blueprint-permitted feature choice and the explicit presets map", () => {
    const complete = materializeArchitecture({ version: 2 }, { featureNames: ["orders"] })!;
    Reflect.deleteProperty(complete.features.orders.decisions, "use-case-organization");
    Reflect.deleteProperty(complete.features.orders, "presets");
    const issues = validateExplicitArchitecture(complete, { featureNames: ["orders"] });
    expect(issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "architecture.features.orders.decisions.use-case-organization", code: "required" }),
      expect.objectContaining({ field: "architecture.features.orders.presets", code: "required" }),
    ]));
  });

  it("schema requires explicit structure, choices, and feature declarations", () => {
    const validate = new Ajv({ allErrors: true }).compile(architectureConfigSchema);
    const complete = materializeArchitecture({ version: 2 }, { featureNames: ["orders"] })!;
    expect(validate(complete)).toBe(true);
    expect(validate({ version: 2 })).toBe(false);
  });
});
