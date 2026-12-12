import Ajv from "ajv";
import { describe, expect, it } from "vitest";

import { authorRepositoryConfiguration, repositoryConfigSchema } from "@monoatlas/analyzer/architecture";
import { resolveRepositoryConfig, validateExplicitRepositoryConfig } from "@monoatlas/analyzer/config";

import { explicitFixtureConfig } from "../../../../../../../tests/support/explicit-fixture-config.js";

const validate = new Ajv({ allErrors: true, strict: false }).compile(repositoryConfigSchema);

function declaration(analysis) {
  const config = explicitFixtureConfig();
  config.tooling.tools.knip.analysis = analysis;
  return authorRepositoryConfiguration(config);
}

describe("explicit Knip analysis mode", () => {
  it.each([
    { production: false, strict: false },
    { production: true, strict: false },
    { production: true, strict: true },
  ])("preserves the declared mode through canonical resolution: %j", (analysis) => {
    const config = declaration(analysis);
    const before = structuredClone(config);
    expect(validate(config), JSON.stringify(validate.errors)).toBe(true);
    expect(resolveRepositoryConfig(config, process.cwd()).tooling.tools.knip.analysis).toEqual(analysis);
    expect(config).toEqual(before);
  });

  it("does not synthesize a mode when the optional declaration is absent", () => {
    const config = authorRepositoryConfiguration(explicitFixtureConfig());
    delete config.tooling.tools.knip.analysis;
    expect(resolveRepositoryConfig(config, process.cwd()).tooling.tools.knip).not.toHaveProperty("analysis");
  });

  it.each([
    {}, { production: true }, { strict: true },
    { production: "true", strict: false },
    { production: false, strict: true },
    { production: true, strict: true, ignoreErrors: true },
    null, [],
  ])("rejects incomplete or contradictory declarations: %j", (analysis) => {
    const config = declaration(analysis);
    expect(validate(config)).toBe(false);
    expect(() => resolveRepositoryConfig(config, process.cwd())).toThrow();
  });

  it("names missing mode declarations before applying any proposals", () => {
    const config = declaration({ production: true });
    expect(validateExplicitRepositoryConfig(config)).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "tooling.tools.knip.analysis.strict", code: "required" }),
    ]));
  });

  it.each([1, 2])("rejects obsolete configVersion %i at the public reader", (configVersion) => {
    const config = authorRepositoryConfiguration(explicitFixtureConfig());
    config.configVersion = configVersion;
    expect(() => resolveRepositoryConfig(config, process.cwd())).toThrow();
  });
});

describe("Knip configuration hint policy", () => {
  it("defaults to disabled and preserves an explicit failure policy", () => {
    const config = authorRepositoryConfiguration(explicitFixtureConfig());
    const resolved = resolveRepositoryConfig(config, process.cwd());
    expect(resolved.tooling.tools.knip).not.toHaveProperty("treatConfigHintsAsErrors");

    config.tooling.tools.knip.treatConfigHintsAsErrors = true;
    expect(validate(config), JSON.stringify(validate.errors)).toBe(true);
    expect(resolveRepositoryConfig(config, process.cwd()).tooling.tools.knip.treatConfigHintsAsErrors).toBe(true);

    config.tooling.tools.knip.treatConfigHintsAsErrors = "yes";
    expect(validate(config)).toBe(false);
  });
});
