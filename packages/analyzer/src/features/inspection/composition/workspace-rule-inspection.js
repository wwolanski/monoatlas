import { minimatch } from "minimatch";

import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { composeRuleApplications } from "#src/features/rules/domain/rule-applications.js";

const IMPORT_ALIAS_RULE_ID = "IMPORT-002";
const DOUBLE_ASSERTION_RULE_ID = "TYPESCRIPT-003";
const TYPESCRIPT_EXTENSIONS = new Set([".cts", ".mts", ".ts", ".tsx"]);
const SOURCE_EXTENSIONS = "{cjs,cts,js,jsx,mjs,mts,ts,tsx}";
const definitions = Object.values(lintMessageRegistry).flatMap(Object.values);

function normalizedPath(value) {
  return typeof value === "string" ? value.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, "") : "";
}

function inside(parent, child) {
  const root = normalizedPath(parent);
  const candidate = normalizedPath(child);
  return root === "." || candidate === root || candidate.startsWith(`${root}/`);
}

function sourceRootForApplication(app) {
  const source = app?.paths?.source;
  if (typeof source === "string" && source.trim()) return normalizedPath(source);
  const root = normalizedPath(app?.root);
  const directory = app?.architecture?.directories?.source;
  return typeof directory === "string" && directory.trim()
    ? [root, normalizedPath(directory)].filter(Boolean).join("/")
    : "";
}

function ownerAlias(app, tooling, sourceRoot) {
  const override = app?.rules?.[IMPORT_ALIAS_RULE_ID];
  const ownerOptions = override && typeof override === "object" ? override.options ?? {} : {};
  const global = tooling?.rules?.[IMPORT_ALIAS_RULE_ID];
  const globalOptions = global && typeof global === "object" ? global.options ?? {} : {};
  const configuredFiles = override ? ownerOptions.files : globalOptions.files;
  if (typeof ownerOptions.canonicalAlias === "string" && ownerOptions.canonicalAlias.trim()) {
    const probe = `${sourceRoot === "." ? "" : `${sourceRoot}/`}__monoatlas_scope_probe__.ts`;
    if (Array.isArray(configuredFiles) && !configuredFiles.some((pattern) => minimatch(probe, pattern, { dot: true }))) {
      return { alias: null, reason: "The owner-level IMPORT-002 file scope excludes this source root." };
    }
    return { alias: ownerOptions.canonicalAlias.trim().replace(/\/+$/, ""),
      files: ownerOptions.files, relativePolicy: ownerOptions.relativePolicy ?? "forbid-all",
      reason: "Configured by the owner-level IMPORT-002 override." };
  }
  const probe = `${sourceRoot === "." ? "" : `${sourceRoot}/`}__monoatlas_scope_probe__.ts`;
  const inExplicitScope = Array.isArray(configuredFiles) && configuredFiles.some((pattern) =>
    minimatch(probe, pattern, { dot: true }));
  const configuredSource = normalizedPath(tooling?.paths?.source);
  const sourceMatchesSettings = configuredSource === sourceRoot;
  if ((!Array.isArray(configuredFiles) || inExplicitScope || override) && sourceMatchesSettings) {
    const alias = ownerOptions.canonicalAlias ?? (!override ? globalOptions.canonicalAlias : undefined) ?? tooling?.alias;
    if (typeof alias === "string" && alias.trim()) {
      return { alias: alias.trim().replace(/\/+$/, ""), files: configuredFiles,
        relativePolicy: ownerOptions.relativePolicy ?? (!override ? globalOptions.relativePolicy : undefined) ?? "forbid-all",
        reason: "Configured with the owner's source root." };
    }
  }
  return { alias: null, reason: "The repository reference has no unambiguous owner alias; exact TypeScript path inference is available during ESLint execution." };
}

function applicationSource({ ruleId, owner, targetOwner, targetId, targetPath, scope, applicability = "applicable",
  parameters = {}, unresolvedInputs = [], origin }) {
  return {
    ruleId, scope, owner, applicability,
    target: { id: targetId, owner: targetOwner, module: "workspace", paths: [targetPath] },
    parameters, unresolvedInputs, conditions: [], origins: [{ kind: "workspace-rule-scope", id: origin }],
  };
}

function scopedApplications({ app, pkg, sourceRoot, path, tooling, rules }) {
  const sources = [];
  if (sourceRoot && inside(sourceRoot, path)) {
    const typedPath = TYPESCRIPT_EXTENSIONS.has(path.slice(path.lastIndexOf(".")).toLowerCase());
    const directoryPath = !typedPath && !/\.[^/]+$/.test(path);
    if (typedPath || directoryPath) {
      const owner = app?.id ?? pkg?.id ?? "repository";
      const targetOwner = app?.id ?? pkg?.name ?? "repository";
      const source = applicationSource({ ruleId: DOUBLE_ASSERTION_RULE_ID, owner,
        targetOwner, targetId: `workspace:${app?.id ?? pkg?.id}:${DOUBLE_ASSERTION_RULE_ID}`,
        targetPath: sourceRoot, scope: app ? "feature" : "repository",
        origin: `${app?.id ?? pkg?.id}:${DOUBLE_ASSERTION_RULE_ID}` });
      if (!app) { source.scope = "repository"; source.owner = "repository"; }
      sources.push(source);
    }
    if (app) {
      const alias = ownerAlias(app, tooling, sourceRoot);
      sources.push(applicationSource({ ruleId: IMPORT_ALIAS_RULE_ID, owner: app.id,
        targetOwner: app.id, targetId: `workspace:${app.id}:${IMPORT_ALIAS_RULE_ID}`,
        targetPath: sourceRoot, scope: "feature",
        applicability: alias.alias ? "applicable" : "unknown",
        parameters: alias.alias ? { canonicalAlias: alias.alias,
          files: alias.files ?? [`${sourceRoot === "." ? "" : `${sourceRoot}/`}**/*.${SOURCE_EXTENSIONS}`],
          relativePolicy: alias.relativePolicy ?? "forbid-all" } : {},
        unresolvedInputs: alias.alias ? [] : [{ source: "owner-alias", status: "unknown", reason: alias.reason }],
        origin: `${app.id}:${IMPORT_ALIAS_RULE_ID}` }));
    }
  }
  return composeRuleApplications({ definitions, sources, rules }).applications.map((application) => ({
    ...application,
    ...(app ? { repositoryOwner: app.owner, repositoryScope: { kind: "application", applicationId: app.id } }
      : { repositoryOwner: pkg?.owner, repositoryScope: { kind: "package", packageId: pkg?.id } }),
  }));
}

function registryFallback(application) {
  return application.origins.length > 0 && application.origins.every((origin) => origin.kind === "registry");
}

/** Project repository-wide ESLint rule scopes as owner-specific path inspection evidence. */
export function projectWorkspaceRuleInspection(inspection, { reference, app = null, pkg = null,
  resolveCoverage = null, relatedRules = [] } = {}) {
  if (pkg?.policy?.enabled === false) return inspection;
  const sourceRoot = app ? sourceRootForApplication(app) : normalizedPath(pkg?.root);
  if (!sourceRoot || !inside(sourceRoot, inspection.path)) return inspection;
  const projected = scopedApplications({ app, pkg, sourceRoot, path: inspection.path,
    tooling: reference.tooling, rules: { ...reference.tooling.rules, ...(app?.rules ?? {}) } });
  const replaceable = new Set([IMPORT_ALIAS_RULE_ID, DOUBLE_ASSERTION_RULE_ID]);
  const ruleApplications = [
    ...inspection.ruleApplications.filter((application) => !(replaceable.has(application.ruleId) && registryFallback(application))),
    ...projected,
  ];
  const extraRules = projected.map(({ ruleId }) => ruleId);
  const context = inspection.context
    ? { ...inspection.context, rules: [...new Set([...(inspection.context.rules ?? []), ...extraRules])] }
    : inspection.context;
  const rules = { ...reference.tooling.rules, ...(app?.rules ?? {}) };
  const coverage = resolveCoverage?.({ path: inspection.path, ruleApplications, rules, relatedRules,
    tooling: reference.tooling, architecture: app?.architecture ?? null }) ?? inspection.coverage;
  const options = (inspection.server || inspection.package) && inspection.options
    ? { ...inspection.options, controls: ruleApplications }
    : inspection.options;
  const node = inspection.server && inspection.node
    ? { ...inspection.node, rules: [...new Set([...inspection.node.rules, ...extraRules])] }
    : inspection.node;
  return { ...inspection, node, context, options, ruleApplications, coverage };
}
