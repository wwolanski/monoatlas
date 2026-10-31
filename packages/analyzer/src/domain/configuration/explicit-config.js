import { repositoryConfigurationCatalog } from "#src/domain/architecture/repository-configuration.js";
import { clientTestingCatalog } from "#src/domain/architecture/client-testing.js";
import { validateExplicitArchitecture } from "#src/domain/architecture/explicit-architecture.js";

const mapping = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** Missing declarations are distinct from explicit null, false and empty collections. */
export function validateExplicitRepositoryConfig(config, { resolved = false } = {}) {
  const issues = [];
  const issue = (field, code, message, hint = "Declare the intended value explicitly. Review repoatlas config --proposal to prepare a complete document. Missing values are proposals until explicitly saved.") =>
    issues.push({ field, code, message, hint });
  const fields = (value, prefix, required, extra = []) => {
    if (!mapping(value)) { issue(prefix || ".repoatlas/config.yaml", "invalid-declaration", "Expected an explicit configuration mapping."); return false; }
    for (const key of required) if (!Object.hasOwn(value, key) || value[key] === undefined) {
      issue(prefix ? `${prefix}.${key}` : key, "missing-declaration", "Required declaration is missing; dependent checks have not run.");
    }
    for (const key of Object.keys(value)) if (![...required, ...extra].includes(key)) {
      issue(prefix ? `${prefix}.${key}` : key, "unknown-declaration", "Unknown configuration declaration; it cannot configure any check.", "Correct the field name using the published configuration contract.");
    }
    return true;
  };
  if (!fields(config, "", ["configVersion", ...Object.keys(repositoryConfigurationCatalog.defaults)], resolved ? ["root"] : [])) return issues;
  if (Object.hasOwn(config, "configVersion") && config.configVersion !== repositoryConfigurationCatalog.version) issue("configVersion", "unsupported-version", `Supported configVersion is ${repositoryConfigurationCatalog.version}.`);
  if (Object.hasOwn(config, "rulePolicy") && config.rulePolicy !== "registry") issue("rulePolicy", "invalid-declaration", 'rulePolicy must explicitly select "registry"; rules contains the reviewed overrides.');
  if (config.applications !== undefined && config.applications !== null && fields(config.applications, "applications", Object.keys(config.applications))) {
    for (const [id, app] of Object.entries(config.applications)) {
      if (!fields(app, `applications.${id}`, ["kind", "root", "testing"])) continue;
      if (app.testing !== undefined && app.testing !== null) fields(app.testing, `applications.${id}.testing`, Object.keys(clientTestingCatalog.options));
    }
  }
  if (config.paths !== undefined) fields(config.paths, "paths", config.applications
    ? ["packages", "tsconfig"] : Object.keys(repositoryConfigurationCatalog.defaults.paths), resolved && config.applications ? ["source", "features", "tests"] : []);
  if (config.architecture !== undefined) issues.push(...validateExplicitArchitecture(config.architecture));
  for (const key of ["typescript", "typeLocality", "packagePolicy", "testing"]) {
    if (config[key] !== undefined) fields(config[key], key, Object.keys(repositoryConfigurationCatalog.defaults[key]), resolved && key === "testing" ? ["client"] : []);
  }
  if (config.tools !== undefined && fields(config.tools, "tools", Object.keys(repositoryConfigurationCatalog.defaults.tools))) {
    for (const [key, defaults] of Object.entries(repositoryConfigurationCatalog.defaults.tools)) {
      if (config.tools[key] !== undefined) fields(config.tools[key], `tools.${key}`, Object.keys(defaults),
        key === "knip" ? ["analysis"] : resolved && key === "typecheck" ? ["project"] : []);
    }
    if (config.tools.knip?.analysis !== undefined) fields(config.tools.knip.analysis, "tools.knip.analysis", ["production", "strict"]);
  }
  if (mapping(config.packagePolicy?.packages)) for (const [name, entry] of Object.entries(config.packagePolicy.packages)) {
    if (fields(entry, `packagePolicy.packages.${name}`, ["enabled", "layout", "layers", "sourceEntrypoints", "allowedDependencies", "enforcePublicImports", "typeLocality"]) && entry.layers !== undefined) {
      fields(entry.layers, `packagePolicy.packages.${name}.layers`, Object.keys(repositoryConfigurationCatalog.packageLayers));
    }
  }
  for (const [index, entry] of (Array.isArray(config.testing?.packages) ? config.testing.packages : []).entries()) {
    fields(entry, `testing.packages[${index}]`, ["path", "source", "tests", "environment", "coverage"]);
  }
  for (const [index, entry] of (Array.isArray(config.testing?.roots) ? config.testing.roots : []).entries()) fields(entry, `testing.roots[${index}]`, ["path", "ownership"]);
  if (mapping(config.rules)) for (const [id, control] of Object.entries(config.rules)) {
    if (typeof control !== "boolean") fields(control, `rules.${id}`, ["enabled", "severity", "options", "exceptions"]);
  }
  if (config.scaffolding !== undefined && config.scaffolding !== null && fields(config.scaffolding, "scaffolding", ["version", "selection", "runtime"])) {
    if (config.scaffolding.selection !== undefined) fields(config.scaffolding.selection, "scaffolding.selection", ["excluded", "examples"], ["starters"]);
  }
  return issues;
}

export class ConfigurationContractError extends Error {
  constructor(issues) {
    super(`.repoatlas/config.yaml: incomplete or invalid explicit configuration:\n${issues.map((issue) => `- ${issue.field}: ${issue.message}`).join("\n")}`);
    this.name = "ConfigurationContractError";
    this.issues = issues;
  }
}

export function assertExplicitRepositoryConfig(config, options) {
  const issues = validateExplicitRepositoryConfig(config, options);
  if (issues.length) throw new ConfigurationContractError(issues);
}
