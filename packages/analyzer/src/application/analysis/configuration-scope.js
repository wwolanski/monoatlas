const CONFIGURATION_SCOPE_API_VERSION = "repoatlas.configuration-scope/v1";

function exclusion(field, reason, values) {
  return { field, reason, ...(values?.length ? { values: [...values] } : {}) };
}

/** Summarize declared and command-selected analysis scope without implying execution. */
export function repositoryConfigurationScope(config, { command = "check", eslintArgs = [] } = {}) {
  const exclusions = [];
  if (config.applications === null) {
    exclusions.push(exclusion("applications", "No applications are declared."));
  }
  for (const [id, application] of Object.entries(config.applications ?? {})) {
    if (application.testing === null) {
      exclusions.push(exclusion(`applications.${id}.testing`, "Application-specific test layout and tooling are not configured; generic test and import checks may still apply."));
    }
  }
  if (config.architecture === null) {
    exclusions.push(exclusion("architecture", "Reference architecture checks are not configured."));
  }
  for (const name of ["source", "features", "packages", "tests"]) {
    if (config.paths?.[name] === null) {
      exclusions.push(exclusion(`paths.${name}`, `The optional ${name} path scope is disabled.`));
    }
  }
  if (config.paths?.tsconfig === null) {
    exclusions.push(exclusion("paths.tsconfig", "The primary TypeScript project for type-locality is not configured; explicit typecheck projects may still run."));
  }
  if (config.testing?.packages === null || Array.isArray(config.testing?.packages) && config.testing.packages.length === 0) {
    exclusions.push(exclusion("testing.packages", "No package test scopes are configured."));
  }
  for (const name of ["eslint", "typecheck", "knip"]) {
    if (config.tools?.[name]?.enabled === false) {
      exclusions.push(exclusion(`tools.${name}.enabled`, `${name} is explicitly disabled.`));
    }
  }
  if (config.packagePolicy?.enabled === false) {
    exclusions.push(exclusion("packagePolicy.enabled", "Package policy checks are explicitly disabled."));
  }
  for (const [ruleId, control] of Object.entries(config.rules ?? {})) {
    const enabled = typeof control === "boolean" ? control : control?.enabled;
    if (enabled === false) exclusions.push(exclusion(`rules.${ruleId}.enabled`, "This rule is explicitly disabled."));
    const exceptions = typeof control === "object" && control !== null ? control.exceptions : [];
    if (Array.isArray(exceptions) && exceptions.length > 0) {
      exclusions.push(exclusion(`rules.${ruleId}.exceptions`, "These repository-relative paths are excepted for this rule.", exceptions));
    }
  }
  if (Array.isArray(config.ignores) && config.ignores.length > 0) {
    exclusions.push(exclusion("ignores", "These patterns are exclusions for providers that honor repository ignores.", config.ignores));
  }

  const commandExclusions = [];
  const addCommandExclusion = (field, reason) => commandExclusions.push(exclusion(field, reason));
  if (command === "lint") {
    addCommandExclusion("repository checks", "The lint command does not select native repository scanner stages; type-locality and repository extension checks remain part of lint unless --eslint-only is selected.");
    addCommandExclusion("tools.typecheck", "The lint command does not select typecheck.");
    addCommandExclusion("tools.knip", "The lint command does not select dead-code checks.");
  } else if (command === "typecheck") {
    addCommandExclusion("lint", "The typecheck command does not select lint checks.");
    addCommandExclusion("repository checks", "The typecheck command does not select repository checks.");
    addCommandExclusion("tools.knip", "The typecheck command does not select dead-code checks.");
  } else if (command === "dead-code") {
    addCommandExclusion("lint", "The dead-code command does not select lint checks.");
    addCommandExclusion("repository checks", "The dead-code command does not select repository checks.");
    addCommandExclusion("tools.typecheck", "The dead-code command does not select typecheck.");
  } else if (command === "repo") {
    addCommandExclusion("tools.eslint", "The repo command runs repository checks without the ESLint command.");
    addCommandExclusion("tools.typecheck", "The repo command does not select typecheck.");
    addCommandExclusion("tools.knip", "The repo command does not select dead-code checks.");
  }
  if (eslintArgs.includes("--eslint-only")) {
    addCommandExclusion("--eslint-only", "RepoAtlas lint checks are excluded from the lint portion; other selected stages may still run.");
  }
  if (eslintArgs.includes("--checks-only")) {
    addCommandExclusion("--checks-only", "The ESLint command is excluded from this lint selection.");
  }

  return {
    apiVersion: CONFIGURATION_SCOPE_API_VERSION,
    status: "explicit",
    exclusions,
    command: { name: command, exclusions: commandExclusions },
  };
}

export function unavailableConfigurationScope(command) {
  return {
    apiVersion: CONFIGURATION_SCOPE_API_VERSION,
    status: "invalid",
    exclusions: [],
    command: { name: command, exclusions: [] },
  };
}
