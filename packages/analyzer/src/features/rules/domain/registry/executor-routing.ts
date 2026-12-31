import {
  type ArchitectureElement, elementSupportsOwner, graphRuleElement, isSourceLintExecutor, lintElement, moduleRules,
  systemRuleElement, workspaceProfiles,
} from "#src/features/architecture/contracts.js";
import { lintToolForRuleExecutor } from "#src/features/architecture/primitives.js";
import { clientStageExecutors } from "#src/features/rules/domain/registry/client-stage-executors.js";
import type { RuleDefinition, RuleExecutor } from "#src/features/rules/domain/registry/model.types.js";

type Workspace = keyof typeof workspaceProfiles;
type Producer = "clients" | "servers" | "tools" | "system" | "repository" | "extensions" | "typecheck-project" | "testing-static";
type Executor = Pick<RuleExecutor, "provider" | "integration" | "rule">;
const clientChecks = new Set(Object.values(clientStageExecutors).flat().map(({ rule }) => rule));
const nativeStyleRuleIds = new Set([
  "STYLE-007", "STYLE-008", "STYLE-010", "STYLE-011", "STYLE-012", "STYLE-013", "STYLE-014", "STYLE-015", "STYLE-016", "STYLE-017",
]);
const oxlintClientRuleIds = new Set(["STYLE-009", "BOUNDARY-074", "BOUNDARY-075"]);
const oxlintTypedRuleIds = new Set(["TYPESCRIPT-008"]);

function clientCheckElement(code: string, rule: string): ArchitectureElement {
  switch (rule) {
    case "file-lines": return "sourceFile";
    case "test-only-public-export": return "moduleEntry";
    case "client-test-layout": case "client-test-required-files": return "testPlan";
    case "client-test-tooling": case "library-dependencies": return "dependencyPlan";
    case "react-platform": return "browserModule";
    case "repository-symlink": case "source-directory": return "declaredPath";
    case "reference-structure": return code === "STRUCTURE-005" ? "application" : "declaredPath";
    case "style-policy": return nativeStyleRuleIds.has(code) || ["STYLE-001", "STYLE-002", "STYLE-003", "STYLE-004"].includes(code) ? "browserModule" : "clientModule";
    default: return "clientModule";
  }
}

/** Resolve the element inspected by the registration before considering any worker. */
export function inspectedElement(code: string, executor: Executor): ArchitectureElement | undefined {
  const { provider, integration, rule } = executor;
  if (provider === "oxlint" && integration === "native") {
    if (nativeStyleRuleIds.has(code)) return "browserModule";
    if (oxlintClientRuleIds.has(code)) return "browserModule";
    if (oxlintTypedRuleIds.has(code)) return "typedExpression";
  }
  if (lintToolForRuleExecutor(executor)) {
    const element = lintElement(executor);
    // The local and graph implementations of a package import inspect the same edge.
    return element && Object.hasOwn(moduleRules, rule) ? graphRuleElement(code) ?? element : element;
  }
  if (integration === "cli" && (provider === "typescript" || provider === "knip")) return "project";
  if (integration === "repository-check") return rule === "type-locality" ? "workspace" : "source";
  if (provider === "oxlint" && integration === "native" && rule.startsWith("vitest/")) return "testSuite";
  if (provider !== "monoatlas" || integration !== "native") return;
  if (clientChecks.has(rule)) return clientCheckElement(code, rule);
  switch (rule) {
    case "configuration-anchors": case "codegraph-source-index": return "repositoryConfiguration";
    case "workspace-graph": return graphRuleElement(code);
    case "operation-contracts": return "source";
    case "extension-realization": case "port-realization": return "moduleSource";
    case "package-ports-and-adapters": return "packageFeature";
    case "system-contract": return systemRuleElement(code);
    case "server-architecture": return "serverModule";
    case "testing-static-policy": return "testSuite";
    case "testing-system": case "testing-quality/node-test": case "testing-quality/playwright":
    case "test-evidence": case "test-async-assertions": case "playwright-async-operations": return "testSuite";
  }
}

/** Worker selection cannot extend the ownership of the inspected element. */
export function executorProducer(code: string, executor: Executor, profile: string, testing = true): Producer | undefined {
  const element = inspectedElement(code, executor);
  if (!element || !elementSupportsOwner(element, profile)) return;
  const { provider, integration, rule } = executor;
  if (provider === "monoatlas" && integration === "native" && rule === "style-policy" && nativeStyleRuleIds.has(code)) return "repository";
  if (provider === "oxlint" && integration === "native") {
    if (nativeStyleRuleIds.has(code)) return "repository";
    if (oxlintClientRuleIds.has(code)) {
      if (profile === workspaceProfiles.client) return "clients";
      if (profile === workspaceProfiles.package) return "tools";
      return;
    }
    if (oxlintTypedRuleIds.has(code) || isSourceLintExecutor(executor)) {
      if (profile === workspaceProfiles.client) return "clients";
      if (profile === workspaceProfiles.package || profile === workspaceProfiles.server) return "tools";
      return;
    }
  }
  if (provider === "typescript") return "typecheck-project";
  if (provider === "knip") return "tools";
  if (provider === "oxlint" && integration === "native") return testing ? "testing-static" : undefined;
  if (provider === "@vitest/eslint-plugin" && testing) return "testing-static";
  if (lintToolForRuleExecutor(executor)) return profile === workspaceProfiles.client ? "clients" : "tools";
  if (integration === "repository-check" && rule !== "type-locality") return "extensions";
  if (rule === "system-contract") return "system";
  if (rule === "port-realization") {
    return profile === workspaceProfiles.client ? "clients" : profile === workspaceProfiles.server ? "servers" : "repository";
  }
  if (rule === "file-lines" || rule === "test-only-public-export" || clientStageExecutors["client-testing"].some((item) => item.rule === rule)) return "repository";
  if (clientChecks.has(rule)) return profile === workspaceProfiles.client ? "clients" : "repository";
  if (element === "testSuite") return testing ? "testing-static" : undefined;
  if (element === "serverModule") return "servers";
  if (element === "clientModule") return "clients";
  if (rule === "type-locality") {
    if (profile === workspaceProfiles.package) return "tools";
    return profile === workspaceProfiles.server ? "servers" : "clients";
  }
  return "repository";
}

export function ruleWorkspaces(definition: Pick<RuleDefinition, "code" | "executors">, targets = ruleTargets(definition)): Workspace[] {
  return (Object.keys(workspaceProfiles) as Workspace[]).filter((workspace) =>
    targets.some(({ profiles }) => profiles.includes(workspace)));
}

const recognitionLimits = {
  repositoryConfiguration: "Checks declared repository configuration and index inputs. Unreadable inputs leave a gap.",
  application: "Requires a declared application and its configured paths. A runtime dependency alone does not identify a host.",
  workspace: "Requires a managed workspace and its observed files or edges. Unresolved consumers leave a gap.",
  source: "Checks selected source files using static syntax. Runtime-generated code is outside the observation.",
  sourceFile: "Counts physical lines in eligible code files. Test, fixture, hidden and ignored directories are excluded.",
  typeScriptSource: "Inspects parsed TypeScript syntax. A syntax check does not validate inferred types.",
  typeContract: "Checks recognized production type files and declarations. Fixtures and unrelated source files are excluded.",
  typedExpression: "Requires a parsed TypeScript file in the manifest and an unambiguous owner project. JavaScript has no typed coverage.",
  importSpecifier: "Checks static code specifiers against the source project's emission settings. Computed runtime paths are excluded.",
  project: "Requires an explicit project and its provider result. Command completion alone cannot prove coverage of every file.",
  testSuite: "Checks statically recognized tests in the selected runner's scope. Unobserved tests have no result.",
  testPlan: "Requires a declared testing plan and its selected files. Presence of a runner dependency is insufficient.",
  declaredPath: "Checks declared paths and expected entries against the owner inventory. Incomplete inventories leave a gap.",
  dependencyPlan: "Checks dependencies required by the active plan against manifests and installed versions. Optional integrations require selection.",
  feature: "Checks configured feature roles and static dependencies. Undeclared directory layouts cannot establish a role.",
  moduleEntry: "Checks declared module entries and statically resolved exports. Computed exports and unresolved chains leave a gap.",
  moduleLayer: "Requires a recognized layer and static dependencies. Unknown targets cannot establish a legal dependency.",
  moduleSource: "Checks statically recognized module source and entry roles. Dynamic exports are outside the observation.",
  workflowModule: "Requires a selected state or workflow module. Only statically recognized imports, machine and actor patterns are inspected.",
  integrationOwner: "Checks recognized library imports in the owner's configured roles. Transitive installation alone does not activate an integration.",
  browserModule: "Requires an applicable client role or explicitly declared package module. Browser capability alone does not select a UI library.",
  clientModule: "Requires the client profile and a matching declared role. Only statically recognized source and configuration forms are inspected.",
  serverModule: "Requires declared server roles. Dynamic registration and runtime-generated dependencies may be unresolved.",
  packageFeature: "Requires a declared package layout and matching role. Unknown layer assignments cannot establish coverage.",
  packageContract: "Checks declared package entries and resolved dependencies. Undeclared runtime exports are outside the contract.",
  browserEntry: "Follows statically reachable browser values. Type-only imports do not load a runtime dependency.",
  httpOperation: "Checks declared HTTP operations and statically recognized registrations. Dynamic runtime routes may be unresolved.",
  apiConsumer: "Requires a declared consumer and contract version. A dependency alone does not establish a consumer.",
  generatedArtifact: "Checks declared outputs against observed source inputs. Unknown source freshness leaves a gap.",
  browserExport: "Checks explicit secret-key exports to each declared browser application.",
  browserEnvironment: "Checks direct import.meta.env reads in the client and packages reachable by browser value imports. Computed keys may be unresolved.",
} satisfies Record<ArchitectureElement, string>;

interface Target extends Executor {
  element: ArchitectureElement;
  profiles: (Workspace | "repository")[];
  recognition: string;
}

export function ruleTargets({ code, executors, details }: Pick<RuleDefinition, "code" | "executors"> & Partial<Pick<RuleDefinition, "details">>): Target[] {
  if (!executors.length) throw new RangeError("Missing executor for " + code);
  return executors.map(({ provider, integration, rule }) => {
    const executor = { provider, integration, rule };
    const element = inspectedElement(code, executor);
    if (!element) throw new RangeError(`Missing architecture element for ${code} (${provider}/${rule})`);
    const owners = { ...workspaceProfiles, repository: "repository" } as const;
    const profiles = (Object.keys(owners) as (Workspace | "repository")[])
      .filter((name) => executorProducer(code, executor, owners[name]) !== undefined);
    if (!profiles.length) throw new RangeError(`Missing execution route for ${code} (${provider}/${rule})`);
    return { ...executor, element, profiles, recognition: isSourceLintExecutor(executor) && details?.length ? details.join(" ") : recognitionLimits[element] };
  });
}
