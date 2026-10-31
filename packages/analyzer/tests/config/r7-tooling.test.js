import Ajv from "ajv";
import { describe, expect, it } from "vitest";
import { materializeRepositoryConfig, repositoryConfigSchema, repositoryModelConfigSchema } from "@repoatlas/analyzer/architecture";
import { resolveRepositoryConfig, validateExplicitRepositoryConfig } from "@repoatlas/analyzer/config";
import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";

const ajv = new Ajv({ allErrors: true, strict: false });
const validateV1 = ajv.compile(repositoryConfigSchema);
const validateV2 = ajv.compile(repositoryModelConfigSchema);

function declaration(analysis) {
  return materializeRepositoryConfig({ tools: { knip: { analysis } } });
}

describe("explicit Knip analysis mode", () => {
  it.each([
    { production: false, strict: false },
    { production: true, strict: false },
    { production: true, strict: true },
  ])("preserves the declared mode through v1 and v2 resolution: %j", (analysis) => {
    const config = declaration(analysis);
    const before = structuredClone(config);
    expect(validateV1(config), JSON.stringify(validateV1.errors)).toBe(true);
    expect(resolveRepositoryConfig(config, process.cwd()).tools.knip.analysis).toEqual(analysis);
    const v2 = repositoryModelConfig();
    v2.tooling.tools.knip.analysis = analysis;
    expect(validateV2(v2), JSON.stringify(validateV2.errors)).toBe(true);
    expect(resolveRepositoryConfig(v2, process.cwd()).tooling.tools.knip.analysis).toEqual(analysis);
    expect(config).toEqual(before);
  });

  it("does not synthesize a mode when the optional declaration is absent", () => {
    const config = materializeRepositoryConfig();
    expect(resolveRepositoryConfig(config, process.cwd()).tools.knip).not.toHaveProperty("analysis");
  });

  it.each([
    {}, { production: true }, { strict: true },
    { production: "true", strict: false },
    { production: false, strict: true },
    { production: true, strict: true, ignoreErrors: true },
    null, [],
  ])("rejects incomplete or contradictory declarations: %j", (analysis) => {
    const v1 = declaration(analysis);
    const v2 = repositoryModelConfig();
    v2.tooling.tools.knip.analysis = analysis;
    expect(validateV1(v1)).toBe(false);
    expect(validateV2(v2)).toBe(false);
    expect(() => resolveRepositoryConfig(v1, process.cwd())).toThrow();
    expect(() => resolveRepositoryConfig(v2, process.cwd())).toThrow();
  });

  it("names missing mode declarations before applying any proposals", () => {
    const config = declaration({ production: true });
    expect(validateExplicitRepositoryConfig(config)).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "tools.knip.analysis.strict", code: "missing-declaration" }),
    ]));
  });
});
