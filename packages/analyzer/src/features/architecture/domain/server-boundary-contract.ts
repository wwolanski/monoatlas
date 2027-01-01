import { classifyCoreDependency } from "#src/features/architecture/domain/core-boundary-contract.js";
import { exportOrigins, forwardedBindings, infrastructureExposure } from "#src/features/architecture/domain/export-origin.js";
import type { ExportEdge } from "#src/features/architecture/domain/export-origin.types.js";
import { fastifyRuleApplications, fastifyRuleIds } from "#src/features/architecture/domain/fastify-contract.js";
import type { PortAdapterGraph } from "#src/features/architecture/domain/import-boundaries.types.js";
import { moduleLayerBoundaryRule } from "#src/features/architecture/domain/module-layer-boundaries.js";
import type { ContractEdge } from "#src/features/architecture/domain/package-contract-graph.types.js";
import {
  directionalPortAdapterDependency, directionalPortAdapterDependencyIds, directionalPortAdapterRules,
  evaluateAdapterDeclaration, portAdapterFilenameIssue, portAdapterFilenameRules, portAdapterSourceFile,
} from "#src/features/architecture/domain/port-adapter-contract.js";
import { publicSurface } from "#src/features/architecture/domain/public-surface.js";
import type { ResolvedRepositoryApplication, RepositoryBusinessUnit, ServerArchitectureConfig } from "#src/features/architecture/domain/repository-model.types.js";
import { resolveServerLocation, serverModuleBoundaryPaths, serverPathInside } from "#src/features/architecture/domain/server-architecture.js";
import { serverRuntimeRuleApplications, serverRuntimeRuleIds } from "#src/features/architecture/domain/server-runtime-contract.js";
import { serverStorageRuleIds } from "#src/features/architecture/domain/server-storage-contract.js";
import { runtimeCycles } from "#src/features/architecture/domain/workspace-graph.js";

type ServerApplication = ResolvedRepositoryApplication & {
  architecture: ServerArchitectureConfig;
  roles: ServerArchitectureConfig["layers"];
  paths: ResolvedRepositoryApplication["paths"] & { shared: string };
};
type ServerEntry = {
  ruleId: string;
  repositoryScope: { kind: string; applicationId: string; unitId?: string };
  repositoryOwner: ServerApplication["owner"];
  paths: readonly string[];
  activation: string;
  affects?: readonly string[];
  module?: string;
  filePresence?: boolean;
  parameters?: object;
};
type ServerObservation = ExportEdge & {
  path: string;
  line?: number;
  column?: number;
  status?: string;
  target?: string | null;
  sourceTarget?: string | null;
  specifier?: string;
  packageName?: string | null;
  dependencyPackage?: string;
  dependencyPath?: string;
  dependencyForm?: string;
  form?: string;
  runtime?: string;
  directIo?: boolean;
  processEnvironment?: boolean;
  api?: string;
  testOnly?: boolean;
  fromOwner?: { workspaceId?: string; applicationId?: string };
  toOwner?: { workspaceId?: string; applicationId?: string };
  fromWorkspaceId?: string;
  toWorkspaceId?: string | null;
  fromApplicationId?: string;
  toApplicationId?: string;
  owner?: { workspaceId?: string; applicationId?: string };
  repositoryOwner?: { workspaceId?: string; applicationId?: string };
  targetOwner?: { workspaceId?: string; applicationId?: string };
  [key: string]: unknown;
};
type ServerAnalysisGraph = { edges?: readonly (ContractEdge & ServerObservation)[]; [key: string]: unknown };
type ServerFinding = { ruleId: string; path: string; line?: number; column?: number; details: string; templateData?: unknown };

// Fixed meanings are owned by registry. This catalog owns server activation and paths.
const roleRules = {
  domain: ["BOUNDARY-001", "BOUNDARY-002", "BOUNDARY-011", "BOUNDARY-012", "BOUNDARY-013", "BOUNDARY-037", "BOUNDARY-049", "BOUNDARY-054"],
  application: ["BOUNDARY-004", "BOUNDARY-013", "BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-038", "BOUNDARY-050", "BOUNDARY-055"],
  infrastructure: ["BOUNDARY-013", "BOUNDARY-048"],
  presentation: ["BOUNDARY-013", "BOUNDARY-047"],
};
export const serverRuleIds = Object.freeze([...new Set([...Object.values(roleRules).flat(),
  "BOUNDARY-007", "BOUNDARY-008", "BOUNDARY-016", "BOUNDARY-020", "BOUNDARY-039", "BOUNDARY-040",
  "BOUNDARY-041", "BOUNDARY-042", "BOUNDARY-051", "BOUNDARY-052", "BOUNDARY-053", "BOUNDARY-056", "BOUNDARY-057", "BOUNDARY-058", "BOUNDARY-063", "API-001", "API-025", "API-006", "API-011", "API-012", "TEST-001", "DEPS-005",
  ...Object.values(directionalPortAdapterRules), ...Object.values(portAdapterFilenameRules).map(({ ruleId }) => ruleId),
  ...fastifyRuleIds, ...serverRuntimeRuleIds, ...serverStorageRuleIds])]);

/** Executable applications and inspection derive their activation from this one catalog. */
export function serverRuleApplications(input: ResolvedRepositoryApplication): ServerEntry[] {
  if (input.profile.id !== "node-server" || !input.architecture || input.architecture.profile !== "module-layered") return [];
  const app = input as ServerApplication;
  const entries: ServerEntry[] = [];
  const add = (ruleId: string, paths: readonly string[], unit: RepositoryBusinessUnit | null = null, activation = "module-layered", filePresence = false, module?: string) => entries.push({ ruleId, paths,
    activation, repositoryOwner: unit?.owner ?? app.owner,
    repositoryScope: unit ? { kind: "business-unit", applicationId: app.id, unitId: unit.id } : { kind: "application", applicationId: app.id },
    ...(filePresence ? { filePresence: true } : {}), ...(module ? { module } : {}) });
  for (const unit of app.units) {
    for (const [role, rules] of Object.entries(roleRules)) for (const ruleId of rules) add(ruleId, [`${unit.path}/${app.roles[role]}`], unit, role);
    for (const ruleId of ["BOUNDARY-007", "BOUNDARY-008", "BOUNDARY-016", "BOUNDARY-053"]) add(ruleId, [unit.path], unit);
    const publicEntry = `${unit.path}/${app.architecture.entries.public}`;
    for (const ruleId of ["API-001", "API-025", "BOUNDARY-057"]) add(ruleId, [publicEntry], unit);
    if (app.architecture.modules[unit.id].portsAndAdapters) {
      const { ports, adapters, portsIn, portsOut, adaptersIn, adaptersOut } = serverModuleBoundaryPaths(app.architecture, unit.id, unit.path);
      add("BOUNDARY-039", [`${unit.path}/${app.roles.infrastructure}`], unit, "ports-and-adapters");
      add("BOUNDARY-040", [portsOut ?? ports], unit, "ports-and-adapters");
      add("BOUNDARY-063", [`${unit.path}/${app.roles.composition}`], unit, "ports-and-adapters");
      add("BOUNDARY-041", ["api", "storage"].map((part) => `${unit.path}/${app.roles.infrastructure}/${part}`), unit, "ports-and-adapters");
      add("API-006", [adaptersOut ?? adapters], unit, "ports-and-adapters");
      add(portAdapterFilenameRules["port-filename"].ruleId, [ports], unit, "ports-and-adapters", false, "ports-and-adapters");
      add(portAdapterFilenameRules["adapter-filename"].ruleId, [adapters], unit, "ports-and-adapters", false, "ports-and-adapters");
      if (portsIn) {
        add("API-012", [publicEntry], unit, "directional", false, "ports-and-adapters");
        const scopes = {
          "adapter-port-direction": [adaptersIn, adaptersOut],
          "adapter-direction-isolation": [adaptersIn, adaptersOut],
          "inbound-port-application-dependencies": [portsIn],
          "port-direction-isolation": [portsIn, portsOut],
          "port-adapter-direction-placement": [ports, adapters],
          "inbound-adapter-port-declaration": [adaptersIn],
        };
        add("API-011", [portsIn], unit, "directional", false, "ports-and-adapters");
        for (const [effectId, paths] of Object.entries(scopes) as [keyof typeof directionalPortAdapterRules, readonly string[]][]) {
          add(directionalPortAdapterRules[effectId], paths, unit, "directional", false, "ports-and-adapters");
        }
      }
    }
    const storage = app.architecture.modules[unit.id].storage;
    if (storage !== undefined) entries.push({ ruleId: "SERVER-003", paths: [unit.path], activation: "module-storage",
      parameters: { storage }, module: "storage", affects: [app.roles.composition], repositoryOwner: unit.owner ?? app.owner,
      repositoryScope: { kind: "business-unit", applicationId: app.id, unitId: unit.id } });
  }
  for (const unitId of Object.keys(app.architecture.fastify?.modules ?? {})) {
    const unit = app.units.find((candidate) => candidate.id === unitId);
    if (unit) add("BOUNDARY-058", [`${unit.path}/register-http.ts`], unit, "declared-http-registration", true, "http");
  }
  for (const ruleId of ["BOUNDARY-007", "BOUNDARY-008", "BOUNDARY-051", "BOUNDARY-056", "TEST-001"]) add(ruleId, [app.paths.source, app.paths.tests]);
  if (app.units.some((unit) => app.architecture.modules[unit.id].portsAndAdapters)) add("BOUNDARY-042", [app.paths.source, app.paths.tests], null, "ports-and-adapters");
  for (const ruleId of ["BOUNDARY-020", "BOUNDARY-052"]) add(ruleId, [app.paths.shared]);
  if (app.units.length > 1) add("DEPS-005", [app.paths.units]);
  const logging = app.architecture.logging;
  if (logging?.requests === true) {
    const factory = app.architecture.fastify?.entry?.file;
    const rootPath = (file: string) => app.root === "." ? file : `${app.root}/${file}`;
    const paths = [...new Set([factory ? rootPath(factory) : app.paths.source,
      ...(logging.bootstrap ? [rootPath(logging.bootstrap)] : [])])];
    const affects = logging.bootstrap ? ["app-assembly", "app-bootstrap"] : ["app-assembly"];
    entries.push({ ruleId: "HTTP-034", paths, activation: "application-logging",
      parameters: { activation: "application-logging" }, module: "logging", affects,
      repositoryOwner: app.owner, repositoryScope: { kind: "application", applicationId: app.id } });
    if (logging.redact?.length) entries.push({ ruleId: "HTTP-035", paths, activation: "application-logging",
      parameters: { activation: "application-logging", redact: logging.redact }, module: "logging", affects,
      repositoryOwner: app.owner, repositoryScope: { kind: "application", applicationId: app.id } });
  }
  return [...entries, ...fastifyRuleApplications(app), ...serverRuntimeRuleApplications(app)];
}

const fastify = (name: string | null | undefined) => name === "fastify" || name?.startsWith("fastify/") || name === "fastify-plugin" || name?.startsWith("@fastify/");
type ServerFact = { path: string; line?: number; column?: number; [key: string]: unknown };
const finding = (ruleId: string, fact: ServerFact, details: string) => ({ ruleId, path: fact.path, line: fact.line, column: fact.column, details });
const normalizedPath = (value: unknown) => (typeof value === "string" ? value : "").replaceAll("\\", "/").split("/").filter((part) => part && part !== ".").join("/");
type ServerLocation = ReturnType<typeof resolveServerLocation>;
const sameUnit = (left: ServerLocation, right: ServerLocation) => left.unit && right.unit && left.unit.id === right.unit.id;
function directionalLocation(location: ServerLocation): { application: boolean; port: "in" | "out" | null; adapter: "in" | "out" | null } {
  return {
    application: location.role === "application",
    port: location.isPortIn ? "in" : location.isPortOut ? "out" : null,
    adapter: location.isAdapterIn ? "in" : location.isAdapterOut ? "out" : null,
  };
}
const privateLayers = new Set(["domain", "application", "infrastructure", "presentation"]);
const applicationWiringRoles = new Set(["app-bootstrap", "app-assembly", "app-plugins"]);
const moduleBoundaryMessages: Readonly<Record<string, string>> = Object.freeze({
  "BOUNDARY-001": "Domain depends on application implementation.",
  "BOUNDARY-002": "Domain depends on infrastructure.",
  "BOUNDARY-004": "Application depends on infrastructure.",
  "BOUNDARY-047": "Presentation depends on concrete infrastructure; inject an application operation.",
  "BOUNDARY-048": "Infrastructure depends on the transport presentation layer.",
  "BOUNDARY-054": "Domain depends on presentation.",
  "BOUNDARY-055": "Application depends on presentation.",
  "BOUNDARY-013": "An inner layer depends on module composition.",
});

function edgeOwnerMatches(edge: ServerObservation, app: ServerApplication, direction: "from" | "to") {
  const from = direction === "from";
  const owner = edge[`${direction}Owner`] ?? (from ? edge.owner ?? edge.repositoryOwner : edge.targetOwner);
  const workspaceId = edge[`${direction}WorkspaceId`] ?? owner?.workspaceId;
  const applicationId = edge[`${direction}ApplicationId`] ?? owner?.applicationId;
  return (workspaceId === undefined || workspaceId === app.workspaceId) &&
    (applicationId === undefined || applicationId === app.id);
}

/** Evaluate independent requirements against resolved imports, effects and adapter points. */
export function evaluateServerArchitecture({ application: app, graph, effects = [], portsAndAdapters = {}, testPaths = [], testOwners = {}, files, ignored = [] }: {
  application: ServerApplication;
  graph?: ServerAnalysisGraph;
  effects?: readonly ServerObservation[];
  portsAndAdapters?: Partial<Pick<PortAdapterGraph, "adapterPoints" | "unknown">>;
  testPaths?: readonly string[];
  testOwners?: Readonly<Record<string, string | null>>;
  files?: readonly string[];
  ignored?: readonly string[];
}): { findings: ServerFinding[]; unknown: (ServerFact | PortAdapterGraph["unknown"][number])[] } {
  const findings: ServerFinding[] = [];
  const unknown: (ServerFact | PortAdapterGraph["unknown"][number])[] = [];
  const edges = (graph?.edges ?? []).filter((edge) => serverPathInside(app.root, edge.path) && edgeOwnerMatches(edge, app, "from"));
  const local = edges.filter(edge => edgeOwnerMatches(edge, app, "to"));
  const origins = exportOrigins(local);
  const adapterGraph = portsAndAdapters ?? {};
  const tests = new Set([...testPaths, ...edges.filter((edge) => edge.testOnly).map((edge) => edge.path)]);
  const fileSet = new Set(files ?? []);
  const add = (id: string, fact: ServerFact, detail: string, templateData?: unknown) => findings.push({ ...finding(id, fact, detail), ...(templateData ? { templateData } : {}) });
  for (const item of publicSurface(local, origins, {
    entry: path => resolveServerLocation(app, path).entryRole === "public",
    infrastructure: path => serverPathInside(app.root, path) && resolveServerLocation(app, path).role === "infrastructure",
    composition: edge => resolveServerLocation(app, edge.path).role === "composition",
    unknown: (site, ruleId, reason) => unknown.push({ ...site, ruleId, reason }),
  })) add(item.ruleId, { ...item }, item.details);
  const dependency = (fact: ServerFact, source: ServerLocation, specifier: string | null | undefined) => {
    const category = classifyCoreDependency(specifier);
    if (source.role === "domain" && category === "presentation") add("BOUNDARY-011", fact, "Domain depends on a presentation framework, including its types.");
    if (source.role === "domain" && category === "transport") add("BOUNDARY-012", fact, "Domain depends on a recognized transport or persistence provider, including its types.");
    if (source.role === "application" && category === "transport") add("BOUNDARY-036", fact, "Application depends on a recognized transport or persistence provider, including its types.");
    if (source.role === "application" && category === "presentation") add("BOUNDARY-035", fact, "Application depends on a presentation framework, including its types.");
    if (source.role === "presentation" && category === "transport" && !fastify(specifier)) add("BOUNDARY-047", fact, "Presentation depends on a concrete transport or persistence provider; inject an application operation.");
    if (fastify(specifier) && !["domain", "application", "presentation", "composition", "app-bootstrap", "app-assembly", "app-plugins"].includes(source.role ?? "")) add("BOUNDARY-056", fact, "Fastify is owned by presentation, module composition and declared application wiring roles.");
  };
  const evaluateEdge = (edge: (typeof edges)[number]) => {
    if (edge.status === "unknown") { unknown.push(edge); return; }
    const source = resolveServerLocation(app, edge.path);
    const targetPath = edge.sourceTarget ?? edge.target;
    const target = typeof targetPath === "string" && serverPathInside(app.root, targetPath) && edgeOwnerMatches(edge, app, "to")
      ? resolveServerLocation(app, targetPath) : null;
    const isTest = tests.has(edge.path);
    const testOwner = isTest ? testOwners[edge.path] ?? null : null;
    const own = target?.unit && (isTest ? testOwner === target.unit.id : sameUnit(source, target));
    const evaluateTargetUnit = (target: ServerLocation & { unit: NonNullable<ServerLocation["unit"]> }) => {
      const cross = !own;
      if (cross && !target.entryRole) {
        if (isTest && testOwner !== null) add("TEST-001", edge, "This test imports another module's private implementation; consume its public contract.");
        else add("BOUNDARY-007", edge, "The target module is accessible through its declared public entry.",
          { entrypoint: `${target.unit.path}/${app.architecture.entries.public}` });
      }
      if (cross && target.role === "infrastructure") add("BOUNDARY-008", edge, "Infrastructure belongs to another module.");
      if (target.entryRole === "http-registration" && !applicationWiringRoles.has(source.role ?? "")) {
        if (edge.runtime === "unknown" || edge.status === "unknown") unknown.push({
          ...edge, ruleId: "BOUNDARY-051", reason: "server-http-registration-importer-unobserved",
        });
        else add("BOUNDARY-051", edge, "Only declared application bootstrap, assembly or plugin code may import a module HTTP registration file.");
      } else if (!isTest && target.entryRole === "public" && own) {
        add("BOUNDARY-016", edge, "Module internals import their own facade; use the underlying owned contract.");
      }
      if (target.isAdapter && target.portsAndAdapters && (!own || !source.isAdapter && source.role !== "composition") &&
          !(isTest && own)) add("BOUNDARY-042", edge, "Keep concrete adapters private to their owning adapters, composition and tests.");
    };
    if (target?.unit) evaluateTargetUnit(target as ServerLocation & { unit: NonNullable<ServerLocation["unit"]> });
    if (isTest) return;
    if (source.entryRole === "public" && edge.form === "re-export" && target?.entryRole === "http-registration") {
      add("BOUNDARY-057", edge, "The public module entry must not expose the HTTP registration function.");
    }
    const evaluateLayerBoundary = (target: ServerLocation) => {
      const sourceLayer = source.unit && target.role?.startsWith("app-") ? "feature" : source.role;
      const targetLayer = target.role?.startsWith("app-") ? "app-wiring" :
        source.role === "shared" && target.unit ? "module" : target.role;
      const ruleId = moduleLayerBoundaryRule(sourceLayer, targetLayer);
      if (ruleId === "BOUNDARY-020") add(ruleId, edge, "Shared code must not depend on application wiring.");
      if (ruleId === "BOUNDARY-052") add(ruleId, edge, "Server shared code must not depend on a business module.");
      if (ruleId === "BOUNDARY-053") add(ruleId, edge, "Keep application wiring outside the business module; supply the required capability at composition.");
      if (own) {
        if (privateLayers.has(source.role ?? "") && moduleBoundaryMessages[ruleId ?? ""]) {
          add(ruleId!, edge, moduleBoundaryMessages[ruleId!]);
        }
        if (source.portsAndAdapters) {
          const directional = source.portsAndAdaptersLayout === "directional";
          const targetsPort = directional ? target.isPortIn || target.isPortOut : target.isPort;
          if (source.role === "infrastructure" && target.role === "application" && !targetsPort) add("BOUNDARY-039", edge, "Infrastructure must consume its own application through declared ports.");
          if ((directional ? source.isPortOut : source.isPort) && target.role === "application" && !targetsPort) {
            add("BOUNDARY-040", edge, "A port depends on its own application implementation.");
          }
          if (source.technical && target.role === "application") add("BOUNDARY-041", edge, "Technical API/storage code depends on application; implement the operation in an adapter.");
          if (directional) {
            const from = directionalLocation(source);
            const to = directionalLocation(target);
            for (const effectId of directionalPortAdapterDependencyIds as readonly (keyof typeof directionalPortAdapterRules)[]) {
              const reason = directionalPortAdapterDependency(effectId, from, to);
              if (reason) add(directionalPortAdapterRules[effectId], edge, reason);
            }
          }
        }
      }
    };
    if (target) evaluateLayerBoundary(target);
    dependency(edge, source, edge.specifier ?? edge.packageName ?? "");
    if (source.entryRole === "public" && target) {
      for (const binding of forwardedBindings(edge)) {
        const site = { path: edge.path, line: binding.line ?? edge.line, column: binding.column ?? edge.column };
        for (const origin of origins(edge, binding.imported, reason => unknown.push({ ...site, ruleId: "API-001", reason }))) {
          if (serverPathInside(app.root, origin.path) && resolveServerLocation(app, origin.path).role === "infrastructure") {
            add("API-001", site, infrastructureExposure(edge.path, binding.exported, origin.path, edge.sourceTarget ?? edge.target ?? origin.path));
          }
        }
      }
    }
    if (target?.entryRole === "public" && !own && source.unit) {
      for (const name of edge.importedNames ?? ["*"]) {
        for (const origin of origins(edge, name, reason => unknown.push({ ...edge, ruleId: "BOUNDARY-008", reason }))) {
          const provider = resolveServerLocation(app, origin.path);
          if (provider.role === "infrastructure" && !sameUnit(source, provider)) {
            add("BOUNDARY-008", edge, `"${name}" exposes private infrastructure from "${origin.path}". Request an application operation from its owner.`);
          }
        }
      }
    }
  };
  for (const edge of edges) evaluateEdge(edge);
  for (const [unitId, file] of Object.entries(app.architecture.fastify?.modules ?? {})) {
    const unit = app.units.find((candidate) => candidate.id === unitId);
    const expected = normalizedPath(unit ? `${unit.path}/register-http.ts` : `${app.root}/${file}`);
    if (Array.isArray(files) && !fileSet.has(expected)) {
      if (ignored.map(normalizedPath).includes(expected)) {
        unknown.push({ ruleId: "BOUNDARY-058", path: expected, reason: "The declared HTTP registration file is excluded from analysis by an ignore rule." });
      } else add("BOUNDARY-058", { path: expected },
        "The declared HTTP module must contain its register-http.ts entry file.");
    }
  }
  const scopedEffects = effects.filter((effect) => serverPathInside(app.root, effect.path) && edgeOwnerMatches(effect, app, "from"));
  const evaluateEffect = (effect: ServerObservation) => {
    if (tests.has(effect.path)) return;
    const source = resolveServerLocation(app, effect.path);
    if (effect.dependencyPackage) dependency(effect, source, effect.dependencyPackage);
    if (source.entryRole === "public" && effect.dependencyForm === "re-export" && typeof effect.dependencyPath === "string" &&
        serverPathInside(app.root, effect.dependencyPath) && edgeOwnerMatches(effect, app, "to") &&
        resolveServerLocation(app, effect.dependencyPath).role === "infrastructure") {
      // Both observers identify a re-export by its declaration and specifier.
      // Keep effect-only evidence when a graph declaration was unavailable.
      const observed = edges.some(edge => edge.path === effect.path && edge.form === "re-export" &&
        edge.line === effect.line && (effect.dependencySpecifier === undefined || edge.specifier === effect.dependencySpecifier) &&
        (edge.forwarded || (edge.sourceTarget ?? edge.target) === effect.dependencyPath));
      if (!observed) add("API-001", effect, infrastructureExposure(effect.path, "*", effect.dependencyPath));

    }
    if (source.entryRole === "public" && effect.dependencyForm === "re-export" && typeof effect.dependencyPath === "string" &&
        serverPathInside(app.root, effect.dependencyPath) && edgeOwnerMatches(effect, app, "to") &&
        resolveServerLocation(app, effect.dependencyPath).entryRole === "http-registration" &&
        !findings.some((item) => item.ruleId === "BOUNDARY-057" && item.path === effect.path)) {
      add("BOUNDARY-057", effect, "The public module entry must not expose the HTTP registration function through a recognized re-export chain.");
    }
    if (effect.directIo && source.role === "domain") add("BOUNDARY-037", effect, `Domain performs direct I/O through ${effect.api}.`);
    if (effect.directIo && source.role === "application") add("BOUNDARY-038", effect, `Application performs direct I/O through ${effect.api}; inject the operation.`);
    if (effect.processEnvironment && source.role === "domain") add("BOUNDARY-049", effect, "Domain reads process environment; pass a validated value explicitly.");
    if (effect.processEnvironment && source.role === "application") add("BOUNDARY-050", effect, "Application reads process environment; inject validated configuration.");
    if (effect.directIo && source.role === "presentation") add("BOUNDARY-047", effect, "Presentation performs direct storage/network I/O; inject an application operation.");
  };
  for (const effect of scopedEffects) evaluateEffect(effect);
  for (const point of adapterGraph.adapterPoints ?? []) {
    if (!serverPathInside(app.root, point.file)) continue;
    const source = resolveServerLocation(app, point.file);
    if (source.portsAndAdaptersLayout !== "directional") {
      if (["missing", "invalid"].includes(point.status)) add("API-006", { path: point.file, ...point.location }, point.reason ?? "The adapter port declaration could not be established.");
      continue;
    }
    if (!source.isAdapterIn && !source.isAdapterOut) continue;
    const side = source.isAdapterIn ? "in" : "out";
    const effectId = side === "in" ? "inbound-adapter-port-declaration" : "adapter-port-declaration";
    const ruleId = side === "in" ? directionalPortAdapterRules["inbound-adapter-port-declaration"] : "API-006";
    const result = evaluateAdapterDeclaration(effectId, point, side);
    if (result.permission === "forbidden") add(ruleId, { path: point.file, ...point.location }, result.reason);
    if (result.permission === "unknown") unknown.push({ ruleId, path: point.file, reason: result.reason });
  }
  for (const path of fileSet) {
    if (!portAdapterSourceFile(path) || tests.has(path)) continue;
    const source = resolveServerLocation(app, path);
    if (!source.portsAndAdapters || !source.isPort && !source.isAdapter) continue;
    const requirement = source.isPort ? portAdapterFilenameRules["port-filename"] : portAdapterFilenameRules["adapter-filename"];
    const filenameIssue = portAdapterFilenameIssue(path, requirement.token);
    if (filenameIssue) add(requirement.ruleId, { path }, filenameIssue);
    if (source.portsAndAdaptersLayout === "directional" &&
        !source.isPortIn && !source.isPortOut && !source.isAdapterIn && !source.isAdapterOut) {
      add(directionalPortAdapterRules["port-adapter-direction-placement"], { path },
      "Move this file into the appropriate in or out directory.");
    }
  }
  const nodeId = (unit: RepositoryBusinessUnit) => `${app.id}:${unit.id}`;
  const cycleNodes = new Map(app.units.map((unit) => [nodeId(unit), { managed: true, owner: unit.owner }]));
  const cycleEdges = edges.filter((edge) => !tests.has(edge.path)).flatMap((edge) => {
    const from = resolveServerLocation(app, edge.path).unit;
    const target = edge.sourceTarget ?? edge.target;
    const to = typeof target === "string" && serverPathInside(app.root, target) && edgeOwnerMatches(edge, app, "to")
      ? resolveServerLocation(app, target).unit : null;
    return from && to ? [{ ...edge, fromWorkspaceId: nodeId(from), toWorkspaceId: nodeId(to) }] : [];
  });
  findings.push(...runtimeCycles(cycleNodes, cycleEdges).map((item) => ({ ...item,
    details: item.details.replace("workspace dependency cycle", "module dependency cycle") })));
  unknown.push(...(adapterGraph.unknown ?? []).filter((item) => serverPathInside(app.root, item.file ?? "")));
  return { findings: [...new Map(findings.map((item) => [`${item.ruleId}:${item.path}:${item.line ?? 0}:${item.column ?? 0}:${["API-001", "API-025"].includes(item.ruleId) ? item.details : ""}`, item])).values()], unknown };
}
