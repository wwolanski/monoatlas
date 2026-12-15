import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";

import {
  architectureConfigSchema,
  compareArchitectureChange,
  createReferenceArchitecture,
  createSeedDesign,
  materializeArchitecture,
  normalizeArchitecture,
} from "@monoatlas/analyzer/architecture";

const reservedNames = ["__proto__", "constructor", "prototype", "repository", "feature-template"];

describe("feature-name contract", () => {
  it.each(reservedNames)("rejects the reserved name %s consistently", (name) => {
    const featureMap = { [name]: {} };
    const validate = new Ajv({ allErrors: true }).compile(architectureConfigSchema);

    expect(() => createReferenceArchitecture({ featureName: name })).toThrow(/feature.?name/i);
    expect(() => normalizeArchitecture({ version: 2, features: featureMap })).toThrow(/feature.?name/i);
    expect(() => createSeedDesign({ featureNames: [name] })).toThrow(/feature.?name/i);
    expect(() => compareArchitectureChange({
      contract: { architecture: { version: 2 } },
      change: { kind: "add-feature", feature: name },
    })).toThrow("change.feature must be a single feature directory name.");
    expect(validate({ version: 2, features: featureMap })).toBe(false);
  });

  it("accepts valid feature names through API, schema and planner inputs", () => {
    const name = "billing_2-api";
    const featureMap = { [name]: {} };
    const validate = new Ajv({ allErrors: true }).compile(architectureConfigSchema);

    expect(createReferenceArchitecture({ featureName: name }).nodes.some((node) => node.path.includes(`/features/${name}`))).toBe(true);
    expect(normalizeArchitecture({ version: 2, features: featureMap })!.features).toHaveProperty(name);
    expect(Object.keys(createSeedDesign({ featureNames: [name] }).architecture.features)).toEqual([name]);
    expect(compareArchitectureChange({
      contract: { architecture: { version: 2 } },
      change: { kind: "add-feature", feature: name },
    }).boundaries.some((entry) => entry.path.includes(`/features/${name}`))).toBe(true);
    expect(validate(materializeArchitecture({ version: 2, features: featureMap }, { featureNames: [name] }))).toBe(true);
  });
});
