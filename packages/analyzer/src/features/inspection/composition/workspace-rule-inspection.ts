import { minimatch } from "minimatch";

import type { RepositoryModelInspection } from "#src/features/architecture/index.js";
import type { inspectRepositoryModelReference, projectModelReference } from "#src/features/architecture/inspection.js";
import { composeRuleApplications, lintMessageRegistry } from "#src/features/rules/index.js";

type ProjectModelReference = typeof projectModelReference;
type InspectRepositoryModelReference = typeof inspectRepositoryModelReference;
type RepositoryModelReference = ReturnType<ProjectModelReference>;
type RepositoryInspection = Omit<RepositoryModelInspection, "ruleApplications"> & {
  ruleApplications: readonly (RepositoryModelInspection["ruleApplications"][number] & RuleApplication)[];
};
type Rules = NonNullable<Parameters<typeof composeRuleApplications>[0]["rules"]>;
type Application = RepositoryModelReference["applications"][number];
type Package = RepositoryModelReference["packages"][number];
type RuleApplication = ReturnType<typeof composeRuleApplications>["applications"][number];
type ApplicationSource = {
  ruleId: string;
  scope: RuleApplication["scope"];
  owner: string;
  applicability: RuleApplication["applicability"];
  target: { id: string; owner: string; module: "workspace"; paths: string[] };
  parameters: Record<string, unknown>;
  unresolvedInputs: readonly unknown[];
  conditions: readonly [];
  origins: readonly { kind: "workspace-rule-scope"; id: string }[];
};
type AliasResult = { alias: null; reason: string } | { alias: string; files?: readonly string[];
  relativePolicy: string; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const IMPORT_ALIAS_RULE_ID = "IMPORT-002";
const DOUBLE_ASSERTION_RULE_ID = "TYPESCRIPT-003";
const TYPESCRIPT_EXTENSIONS = new Set([".cts", ".mts", ".ts", ".tsx"]);
const SOURCE_EXTENSIONS = "{cjs,cts,js,jsx,mjs,mts,ts,tsx}";
const definitions = Object.values(lintMessageRegistry).flatMap(Object.values);

function normalizedPath(value: unknown): string {
  return typeof value === "string" ? value.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, "") : "";
}

function inside(parent: string, child: string): boolean {
  const root = normalizedPath(parent);
  const candidate = normalizedPath(child);
  return root === "." || candidate === root || candidate.startsWith(`${root}/`);
}

function sourceRootForApplication(app: Application | null | undefined): string {
  const source = app?.paths?.source;
  if (typeof source === "string" && source.trim()) return normalizedPath(source);
  const root = normalizedPath(app?.root);
  const architecture = app?.architecture;
  const directory = architecture && "directories" in architecture ? architecture.directories.source : undefined;
  return typeof directory === "string" && directory.trim()
    ? [root, normalizedPath(directory)].filter(Boolean).join("/")
    : "";
}

function ownerAlias(app: Application, tooling: RepositoryModelReference["tooling"], sourceRoot: string): AliasResult {
  const override = app?.rules?.[IMPORT_ALIAS_RULE_ID];
  const overrideRecord = isRecord(override) ? override : null;
  const ownerOptions = overrideRecord && isRecord(overrideRecord.options) ? overrideRecord.options : {};
  const global = isRecord(tooling.rules) ? tooling.rules[IMPORT_ALIAS_RULE_ID] : undefined;
  const globalRecord = isRecord(global) ? global : null;
  const globalOptions = globalRecord && isRecord(globalRecord.options) ? globalRecord.options : {};
  const configuredFiles = override ? ownerOptions.files : globalOptions.files;
  if (typeof ownerOptions.canonicalAlias === "string" && ownerOptions.canonicalAlias.trim()) {
    const probe = `${sourceRoot === "." ? "" : `${sourceRoot}/`}__monoatlas_scope_probe__.ts`;
    if (Array.isArray(configuredFiles) && !configuredFiles.some((pattern) => typeof pattern === "string" && minimatch(probe, pattern, { dot: true }))) {
      return { alias: null, reason: "The owner-level IMPORT-002 file scope excludes this source root." };
    }
    return { alias: ownerOptions.canonicalAlias.trim().replace(/\/+$/, ""),
      ...(Array.isArray(ownerOptions.files) ? { files: ownerOptions.files.filter((pattern): pattern is string => typeof pattern === "string") } : {}),
      relativePolicy: typeof ownerOptions.relativePolicy === "string" ? ownerOptions.relativePolicy : "forbid-all",
      reason: "Configured by the owner-level IMPORT-002 override." };
  }
  const probe = `${sourceRoot === "." ? "" : `${sourceRoot}/`}__monoatlas_scope_probe__.ts`;
  const inExplicitScope = Array.isArray(configuredFiles) && configuredFiles.some((pattern) =>
    typeof pattern === "string" && minimatch(probe, pattern, { dot: true }));
  const configuredSource = normalizedPath(isRecord(tooling.paths) ? tooling.paths.source : null);
  const sourceMatchesSettings = configuredSource === sourceRoot;
  if ((!Array.isArray(configuredFiles) || inExplicitScope || override) && sourceMatchesSettings) {
    const alias = ownerOptions.canonicalAlias ?? (!override ? globalOptions.canonicalAlias : undefined) ?? tooling?.alias;
    if (typeof alias === "string" && alias.trim()) {
      return { alias: alias.trim().replace(/\/+$/, ""),
        ...(Array.isArray(configuredFiles) ? { files: configuredFiles.filter((pattern): pattern is string => typeof pattern === "string") } : {}),
        relativePolicy: typeof ownerOptions.relativePolicy === "string" ? ownerOptions.relativePolicy :
          !override && typeof globalOptions.relativePolicy === "string" ? globalOptions.relativePolicy : "forbid-all",
        reason: "Configured with the owner's source root." };
    }
  }
  return { alias: null, reason: "The repository reference has no unambiguous owner alias; exact TypeScript path inference is available during ESLint execution." };
}

function applicationSource({ ruleId, owner, targetOwner, targetId, targetPath, scope, applicability = "applicable",
  parameters = {}, unresolvedInputs = [], origin }: {
    ruleId: string; owner: string; targetOwner: string; targetId: string; targetPath: string; scope: RuleApplication["scope"];
    applicability?: RuleApplication["applicability"]; parameters?: Record<string, unknown>; unresolvedInputs?: readonly unknown[]; origin: string;
  }): ApplicationSource {
  return {
    ruleId, scope, owner, applicability,
    target: { id: targetId, owner: targetOwner, module: "workspace", paths: [targetPath] },
    parameters, unresolvedInputs, conditions: [], origins: [{ kind: "workspace-rule-scope", id: origin }],
  };
}

function scopedApplications({ app, pkg, sourceRoot, path, tooling, rules }: {
  app: Application | null; pkg: Package | null; sourceRoot: string; path: string;
  tooling: RepositoryModelReference["tooling"]; rules: Rules;
}): RepositoryInspection["ruleApplications"] {
  const sources: ApplicationSource[] = [];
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
    ...(app ? { repositoryOwner: app.owner, repositoryScope: { kind: "application" as const, applicationId: app.id } }
      : { repositoryOwner: pkg!.owner, repositoryScope: { kind: "package" as const, packageId: pkg!.id } }),
  }));
}

function registryFallback(application: RuleApplication): boolean {
  return application.origins.length > 0 && application.origins.every((origin) => isRecord(origin) && origin.kind === "registry");
}

/** Project repository-wide ESLint rule scopes as owner-specific path inspection evidence. */
export function projectWorkspaceRuleInspection(inspection: RepositoryInspection, { reference, app = null, pkg = null,
  resolveCoverage = null, relatedRules = [] }: {
    readonly reference: RepositoryModelReference;
    readonly app?: Application | null;
    readonly pkg?: Package | null;
    readonly resolveCoverage?: NonNullable<Parameters<InspectRepositoryModelReference>[2]>["resolveCoverage"];
    readonly relatedRules?: readonly string[];
  }): RepositoryInspection {
  if (pkg?.policy?.enabled === false) return inspection;
  const sourceRoot = app ? sourceRootForApplication(app) : normalizedPath(pkg?.root);
  if (!sourceRoot || !inside(sourceRoot, inspection.path)) return inspection;
  const projected = scopedApplications({ app, pkg, sourceRoot, path: inspection.path,
    tooling: reference.tooling, rules: { ...reference.tooling.rules as Rules, ...(app?.rules as Rules ?? {}) } });
  const replaceable = new Set([IMPORT_ALIAS_RULE_ID, DOUBLE_ASSERTION_RULE_ID]);
  const ruleApplications = [
    ...inspection.ruleApplications.filter((application) => !(replaceable.has(application.ruleId) && registryFallback(application))),
    ...projected,
  ];
  const extraRules = projected.map(({ ruleId }) => ruleId);
  const context = inspection.context
    ? { ...inspection.context, rules: [...new Set([...(inspection.context.rules ?? []), ...extraRules])] }
    : inspection.context;
  const rules = { ...reference.tooling.rules as Rules, ...(app?.rules as Rules ?? {}) };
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
