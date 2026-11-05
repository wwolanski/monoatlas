import { materializeArchitecture, materializeRepositoryConfig, resolveRepositoryModel } from "@repoatlas/analyzer/architecture";
import { isDeepStrictEqual } from "node:util";

const clone = (value) => structuredClone(value);
const merge = (base, value) => {
  if (value === undefined) return clone(base);
  if (value === null || typeof value !== "object" || Array.isArray(value)) return clone(value);
  return Object.fromEntries([...new Set([...Object.keys(base ?? {}), ...Object.keys(value)])]
    .map((key) => [key, Object.hasOwn(value, key) ? merge(base?.[key], value[key]) : clone(base[key])]));
};

/** Complete a test shorthand as an explicit single or multi-owner repository document. */
export function explicitFixtureConfig(input = {}, options = {}) {
  if (input && typeof input === "object" && input.catalogVersion === 1 && input.workspaces && input.tooling) {
    return clone(input);
  }

  const base = materializeRepositoryConfig();
  const appDeclarations = input.applications ?? {
    client: { kind: "react-client", root: input.applicationRoot ?? (input.root === true ? "." :
      appRootFromSource(input.paths?.source) ?? appRootFromFeatures(input.paths?.features) ?? "."), testing: input.testing?.client ?? null },
  };
  const workspaces = {};
  const applications = {};
  const featureNames = input.featureNames ?? input.units ?? options.featureNames ??
    (Object.keys(input.architecture?.features ?? {}).length ? Object.keys(input.architecture.features) : ["orders"]);
  const architecture = Object.hasOwn(input, "architecture")
    ? input.architecture === undefined || input.architecture === null
      ? null
      : materializeArchitecture(input.architecture, { featureNames })
    : materializeArchitecture({ version: 2 }, { featureNames });
  const ruleControls = Object.fromEntries(Object.entries(input.rules ?? {}).map(([id, value]) => [id, {
    enabled: typeof value === "boolean" ? value : true,
    severity: null,
    options: {},
    exceptions: [],
    ...(typeof value === "boolean" ? {} : value),
  }]));

  for (const [id, declaration] of Object.entries(appDeclarations)) {
    const workspaceId = id;
    const root = declaration.root;
    workspaces[workspaceId] = {
      root,
      manifest: root === "." ? "package.json" : `${root}/package.json`,
    };
    applications[id] = {
      workspaceId,
      profile: { id: "react-client", version: 1 },
      units: [...featureNames],
      architecture: clone(declaration.architecture ?? architecture),
      testing: completeClientTesting(declaration.testing),
      scaffolding: clone(input.scaffolding ?? null),
      rules: clone(declaration.rules ?? {}),
    };
  }

  const toolingInput = { ...input, testing: { ...(input.testing ?? {}) } };
  delete toolingInput.testing.client;
  delete toolingInput.root;
  delete toolingInput.applicationRoot;
  delete toolingInput.applications;
  delete toolingInput.architecture;
  delete toolingInput.scaffolding;
  delete toolingInput.rules;
  delete toolingInput.featureNames;
  delete toolingInput.units;
  const tooling = {
    ...clone(base.tooling),
    ...Object.fromEntries(["paths", "alias", "ignores", "typescript", "typeLocality", "testing", "tools", "rulePolicy"]
      .filter((field) => Object.hasOwn(toolingInput, field)).map((field) => [field, merge(base.tooling[field], toolingInput[field])])),
  };
  if (Array.isArray(tooling.testing.packages)) {
    tooling.testing.packages = tooling.testing.packages.map((pkg) => ({
      source: `${pkg.path}/src`,
      tests: `${pkg.path}/tests`,
      environment: "node",
      coverage: "none",
      ...pkg,
    }));
  }
  tooling.rules = clone(ruleControls);
  if (input.paths?.tsconfig !== undefined) {
    tooling.typescript.projects = input.typescript?.projects ?? [input.paths.tsconfig].filter(Boolean);
    tooling.typescript.lintProject = input.typescript?.lintProject ?? tooling.typescript.projects[0] ?? null;
    if (input.tools?.typecheck?.projects === undefined) {
      tooling.tools.typecheck.projects = [...tooling.typescript.projects];
    }
    if (input.tools?.knip?.project === undefined && input.paths.packages) {
      tooling.tools.knip.project = "auto";
    }
  }
  return {
    catalogVersion: base.catalogVersion,
    workspaces,
    applications,
    packages: clone(input.packages ?? {}),
    unmanaged: {},
    tooling,
  };
}

/** Extract authored declarations only from a value that exactly matches reader output. */
export function authoredFixtureConfig(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) || typeof input.root !== "string" ||
      input.model?.apiVersion !== "repoatlas.repository-model/v1") {
    return clone(input);
  }
  const { model, ...authored } = clone(input);
  delete authored.root;
  let resolved;
  try {
    resolved = resolveRepositoryModel(authored);
  } catch {
    return clone(input);
  }
  return isDeepStrictEqual(model, resolved) ? authored : clone(input);
}

function appRootFromSource(source) {
  if (source === "src") return ".";
  if (typeof source === "string" && source.endsWith("/src")) return source.slice(0, -"/src".length);
  return null;
}

function appRootFromFeatures(features) {
  if (features === "src/features") return ".";
  if (typeof features === "string" && features.endsWith("/src/features")) {
    return features.slice(0, -"/src/features".length);
  }
  return null;
}

function completeClientTesting(testing) {
  if (testing === null || testing === undefined) return null;
  return {
    runner: "vitest",
    layout: "mirrored",
    environment: "jsdom",
    coverage: "v8",
    ...clone(testing),
  };
}
