import path from "node:path";

import { createDiagnostic } from "#src/domain/diagnostics/diagnostic.js";
import { serverPortBoundaryContexts } from "#src/domain/architecture/server-architecture.js";
import { serverRuleApplications, evaluateServerArchitecture } from "#src/domain/architecture/server-boundary-contract.js";
import { evaluateFastifyArchitecture, fastifyRuleIds } from "#src/domain/architecture/fastify-contract.js";
import { getRuleControl } from "#src/domain/rules/rule-controls.js";
import { isRuleEnabled } from "#src/infrastructure/repository/rule-controls.js";
import { collectRuleDefinitions, lintMessageRegistry } from "#src/domain/rules/registry/index.js";
import { collectServerEffectFacts } from "#src/infrastructure/repository/server-effect-facts.js";
import { collectFastifyFacts } from "#src/infrastructure/repository/fastify-facts.js";
import { collectFastifyKnipEntries } from "#src/infrastructure/repository/fastify-knip-facts.js";
import { collectServerPortAdapterFacts } from "#src/infrastructure/repository/port-adapter-facts.js";
import { isIgnoredPath } from "#src/infrastructure/repository/ignored-path.js";
import { createExecutionRecord } from "#src/application/analysis/execution-evidence.js";

const SOURCE_EXTENSIONS = new Set([".js", ".jsx", ".ts", ".tsx", ".mjs", ".mts", ".cjs", ".cts"]);
const definitions = new Map(collectRuleDefinitions(lintMessageRegistry).map(({ definition }) => [definition.code, definition]));
const inside = (parent, child) => child === parent || child.startsWith(`${parent}/`);
const nativeSelected = (command, eslintArgs) => ["check", "repo", "lint"].includes(command) && !eslintArgs.includes("--eslint-only");

function record({ ruleId, owner, status, paths, description, error }) {
  return { ...createExecutionRecord({
    executor: { provider: "repoatlas", integration: "native", rule: "server-architecture" },
    ruleId, status,
    scope: { kind: "paths", paths, coverage: status === "completed" ? "observed" : "unknown", description },
    ...(error ? { error: { message: error } } : {}),
  }), owner };
}

function mergePortGraphs(graphs) {
  const all = graphs.filter(Boolean);
  const unknown = all.flatMap((graph) => graph.unknown ?? []);
  const status = all.some((graph) => graph.status === "error") ? "error"
    : all.some((graph) => graph.status === "unknown") ? "unknown"
      : all.some((graph) => graph.status === "observed") ? "observed" : "not-run";
  const unique = (key) => [...new Map(all.flatMap((graph) => graph[key] ?? []).map((item) => [
    key === "symbols" ? item.id : key === "relations" ? `${item.kind}:${item.source}:${item.target}:${item.location?.file}:${item.location?.line}`
      : key === "adapterPoints" ? item.symbolId : `${item.owner}:${item.nodeId}:${item.path}`,
    item,
  ])).values()];
  return { apiVersion: "repoatlas.ports-and-adapters/v1", status,
    boundaries: unique("boundaries"), symbols: unique("symbols"), relations: unique("relations"),
    adapterPoints: unique("adapterPoints"), unknown };
}

function relevantGraphUnknown(graph, app, eligibleFiles) {
  return (graph?.unknown ?? []).filter((entry) => {
    const file = entry.path ?? entry.file;
    if (file && !eligibleFiles.has(file)) return false;
    return entry.workspaceId === app.workspaceId || entry.fromWorkspaceId === app.workspaceId ||
      entry.owner?.applicationId === app.id || entry.repositoryOwner?.applicationId === app.id;
  });
}

function unknownAppliesToRule(entry, application) {
  const ruleIds = entry.ruleIds ?? (entry.ruleId ? [entry.ruleId] : entry.rule ? [entry.rule] : null);
  if (ruleIds && !ruleIds.includes(application.ruleId)) return false;
  if (["HTTP-007", "HTTP-008"].includes(application.ruleId) && entry.reachable === false) return false;
  const file = entry.path ?? entry.file;
  const paths = application.paths ?? [];
  const owner = entry.repositoryOwner ?? entry.owner;
  const scope = application.repositoryScope ?? {};
  if (owner?.applicationId && scope.applicationId && owner.applicationId !== scope.applicationId) return false;
  if (owner?.workspaceId && scope.workspaceId && owner.workspaceId !== scope.workspaceId) return false;
  if (owner?.unitId && scope.unitId && owner.unitId !== scope.unitId) return false;
  if (file) return paths.some((target) => inside(target, file));
  return true;
}

function renderFix(template, templateData = {}) {
  return template.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_match, key) => {
    if (key === "entrypoint" && typeof templateData.entrypoint === "string" && templateData.entrypoint.length > 0) {
      return templateData.entrypoint;
    }
    return "the declared target";
  });
}

function asDiagnostic(finding, control) {
  const definition = definitions.get(finding.ruleId);
  if (!definition) throw new TypeError(`Unregistered server architecture finding: ${finding.ruleId}`);
  const details = typeof finding.details === "string" ? finding.details : definition.summary;
  const location = finding.path ? { file: finding.path,
    ...(Number.isInteger(finding.line) && finding.line > 0 ? { line: finding.line } : {}),
    ...(Number.isInteger(finding.column) && finding.column > 0 ? { column: finding.column } : {}) } : undefined;
  return createDiagnostic({
    ruleId: finding.ruleId,
    capability: definition.capability ?? `architecture.server.${finding.ruleId.toLowerCase()}`,
    provider: { id: "repoatlas", rule: "server-architecture", version: "1" },
    severity: control.severity ?? definition.defaultSeverity ?? "error",
    certainty: definition.certainty ?? "static-approximation",
    ...(location ? { location } : {}),
    message: `${details} ${renderFix(definition.fix, finding.templateData)}`,
    evidence: finding,
    fix: { available: false, automatic: false },
  });
}

/** Analyze server-owned sources and keep each finding attached to its declared owner/rule. */
export function runWorkspaceServerAnalysis({ root, config, inventory, graph, command = "check", eslintArgs = [], resolverContext } = {}) {
  if (typeof root !== "string" || !Array.isArray(inventory?.files)) {
    throw new TypeError("Server analysis requires a repository root and resolved inventory files.");
  }
  const repositoryRoot = path.resolve(root);
  const model = config?.model ?? config;
  const tooling = config?.tooling ?? model?.tooling ?? {};
  const applications = (model?.applications ?? []).filter((app) => app.profile?.id === "node-server");
  const selected = nativeSelected(command, eslintArgs);
  const diagnostics = [];
  const errors = [];
  const execution = [];
  const unknown = [];
  const appResults = [];
  const portGraphs = [];

  for (const app of applications) {
    const owner = app.owner ?? { kind: "application", applicationId: app.id, workspaceId: app.workspaceId };
    const ownerFiles = inventory.files.filter((file) => file.owner?.applicationId === app.id &&
      ["application", "business-unit"].includes(file.owner.kind) && file.workspaceId === app.workspaceId &&
      inside(app.root, file.path) && SOURCE_EXTENSIONS.has(path.extname(file.path).toLowerCase()) &&
      !isIgnoredPath(file.path, tooling.ignores ?? []));
    const files = [...new Set(ownerFiles.map((file) => file.path))].sort();
    const applicationsForRules = serverRuleApplications(app);
    const eligibleFiles = new Set(files);
    const appUnknown = relevantGraphUnknown(graph, app, eligibleFiles).map((entry) => ({ ...entry, applicationId: app.id }));
    let portsAndAdapters = { apiVersion: "repoatlas.ports-and-adapters/v1", status: "not-run", boundaries: [], symbols: [], relations: [], adapterPoints: [], unknown: [] };
    let evaluation = { findings: [], unknown: [] };
    let effectFacts = { effects: [], unknown: [], errors: [] };
    let fastifyFacts = { routes: [], registrations: [], lifecycle: [], unknown: [], errors: [] };
    let fastifyEvaluation = { findings: [], unknown: [] };
    let knipFacts = { entries: undefined, unknown: [], errors: [] };
    const testsRoot = app.paths?.tests ?? `${app.root}/${app.architecture?.directories?.tests ?? "tests"}`;
    const testPaths = ownerFiles.filter((file) => file.testOnly || inside(testsRoot, file.path)).map((file) => file.path);

    if (!selected) {
      for (const application of applicationsForRules) {
        const paths = files.filter((file) => (application.paths ?? []).some((scopePath) => inside(scopePath, file)));
        execution.push(record({ ruleId: application.ruleId, owner: application.repositoryOwner ?? owner,
          status: "not-selected", paths, description: `Server architecture was not selected for command "${command}".` }));
      }
      appResults.push({ id: app.id, owner, status: "not-run", findings: [], unknown: appUnknown });
      unknown.push(...appUnknown);
      continue;
    }

    const sourceUnknown = files.length ? [] : [{ applicationId: app.id, reason: "no-owned-server-source-files" }];
    const boundaryContexts = serverPortBoundaryContexts(app);
    try {
      effectFacts = collectServerEffectFacts({ root: repositoryRoot, files,
        settings: { ...tooling, root: repositoryRoot, resolverContext } });
      if (boundaryContexts.length > 0) {
        portsAndAdapters = collectServerPortAdapterFacts({ root: repositoryRoot,
          settings: { ...tooling, root: repositoryRoot, resolverContext }, files, boundaryContexts });
        portGraphs.push(portsAndAdapters);
      }
      const relevantGraph = { ...graph,
        edges: (graph?.edges ?? []).filter((edge) => eligibleFiles.has(edge.path)),
        unknown: appUnknown };
      evaluation = evaluateServerArchitecture({ application: app, graph: relevantGraph,
        effects: effectFacts.effects, portsAndAdapters, testPaths });
      if (app.architecture.fastify) {
        fastifyFacts = collectFastifyFacts({ root: repositoryRoot, files: files.filter((file) => !testPaths.includes(file)),
          application: app, graph: relevantGraph, settings: { ...tooling, root: repositoryRoot, resolverContext } });
        knipFacts = collectFastifyKnipEntries({ root: repositoryRoot, tooling, application: app });
        fastifyEvaluation = evaluateFastifyArchitecture({ application: app, facts: fastifyFacts, testPaths,
          knipEntries: knipFacts.entries });
      }
      diagnostics.push(...[...evaluation.findings, ...fastifyEvaluation.findings].flatMap((finding) => {
        const ruleApplication = applicationsForRules.find((entry) => entry.ruleId === finding.ruleId &&
          (entry.paths ?? []).some((target) => inside(target, finding.path)));
        if (!ruleApplication) return [];
        const rules = { ...tooling.rules, ...app.rules };
        const control = getRuleControl(rules, finding.ruleId);
        if (!isRuleEnabled(rules, finding.ruleId, finding.path ?? app.root, { root: repositoryRoot })) return [];
        return [asDiagnostic(finding, control)];
      }));
      unknown.push(...appUnknown, ...sourceUnknown, ...effectFacts.unknown.map((entry) => ({ ...entry, applicationId: app.id })),
        ...portsAndAdapters.unknown.map((entry) => ({ ...entry, applicationId: app.id })),
        ...[...evaluation.unknown, ...fastifyFacts.unknown, ...fastifyEvaluation.unknown, ...knipFacts.unknown].map((entry) => ({ ...entry, applicationId: app.id })));
      errors.push(...[...effectFacts.errors, ...fastifyFacts.errors, ...knipFacts.errors].map((error) => ({ ...error, owner })));
      const failedPaths = effectFacts.errors.map((error) => error.field).filter(Boolean);
      const portAdapterUnknown = new Set(portsAndAdapters.unknown ?? []);
      for (const application of applicationsForRules) {
        const isFastify = fastifyRuleIds.includes(application.ruleId);
        const transportErrors = isFastify ? [...fastifyFacts.errors, ...knipFacts.errors].filter((error) =>
          !error.ruleIds || error.ruleIds.includes(application.ruleId)) : [];
        const declaredPaths = application.paths ?? [];
        const scopedFiles = files.filter((file) => declaredPaths.some((scopePath) => inside(scopePath, file)));
        const rules = { ...tooling.rules, ...app.rules };
        const control = getRuleControl(rules, application.ruleId);
        const activePaths = scopedFiles.filter((file) => isRuleEnabled(rules, application.ruleId, file, { root: repositoryRoot }));
        const status = !control.enabled ? "disabled"
          : !scopedFiles.length ? "unknown"
            : !activePaths.length ? "excepted"
              : transportErrors.length || effectFacts.errors.length && failedPaths.length === 0 || failedPaths.some((failedPath) => activePaths.includes(failedPath))
                ? "failed" : "completed";
        const scopedUnknown = [...appUnknown.filter((entry) => unknownAppliesToRule(entry, application)), ...sourceUnknown,
          ...(application.activation === "ports-and-adapters" ? (portsAndAdapters.unknown ?? []).filter((entry) => unknownAppliesToRule(entry, application)) : []),
          ...(effectFacts.unknown ?? []).filter((entry) => {
            const file = entry.path ?? entry.file;
            return !file || activePaths.includes(file);
          }),
          ...(evaluation.unknown ?? []).filter((entry) => {
            if (portAdapterUnknown.has(entry)) return false;
            const file = entry.path ?? entry.file;
            return !file || activePaths.includes(file);
          }),
          ...(isFastify ? [...fastifyFacts.unknown, ...fastifyEvaluation.unknown, ...knipFacts.unknown].filter((entry) =>
            unknownAppliesToRule(entry, application) && (!(entry.path ?? entry.file) ||
              activePaths.some((file) => inside(entry.path ?? entry.file, file) || inside(file, entry.path ?? entry.file)))) : [])];
        const finalStatus = status === "completed" && scopedUnknown.length ? "unknown" : status;
        execution.push(record({ ruleId: application.ruleId, owner: application.repositoryOwner ?? owner, status: finalStatus,
          paths: scopedFiles, description: `Server architecture ${application.activation} for ${app.id}.`,
          ...(finalStatus === "failed" ? { error: "One or more owned source files could not be read or parsed." } : {}) }));
      }
      const appEvidenceUnknown = [
        ...appUnknown,
        ...sourceUnknown,
        ...(effectFacts.unknown ?? []).map((entry) => ({ ...entry, applicationId: app.id })),
        ...(portsAndAdapters.unknown ?? []).map((entry) => ({ ...entry, applicationId: app.id })),
        ...(evaluation.unknown ?? []).map((entry) => ({ ...entry, applicationId: app.id })),
        ...[...fastifyFacts.unknown, ...fastifyEvaluation.unknown, ...knipFacts.unknown].map((entry) => ({ ...entry, applicationId: app.id })),
      ];
      appResults.push({ id: app.id, owner, status: effectFacts.errors.length || fastifyFacts.errors.length || knipFacts.errors.length ? "error"
        : appEvidenceUnknown.length || portsAndAdapters.status === "unknown" ? "unknown" : "observed",
        findings: [...evaluation.findings, ...fastifyEvaluation.findings], unknown: appEvidenceUnknown,
        ...(app.architecture.fastify ? { fastify: fastifyFacts } : {}) });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push({ stage: "server-architecture", code: "provider-error", message, owner });
      for (const application of applicationsForRules) execution.push(record({ ruleId: application.ruleId,
        owner: application.repositoryOwner ?? owner,
        status: "failed", paths: files.filter((file) => (application.paths ?? []).some((scopePath) => inside(scopePath, file))),
        description: `Server architecture evaluation failed for ${app.id}.`, error: message }));
      unknown.push({ applicationId: app.id, reason: message });
      appResults.push({ id: app.id, owner, status: "error", findings: [], unknown: [{ reason: message }] });
    }
  }

  return { diagnostics, errors, execution, unknown, limitations: selected ? applications.map((app) => ({
    code: "server-static-evidence-boundary",
    owner: app.owner ?? { kind: "application", applicationId: app.id, workspaceId: app.workspaceId },
    message: "Server architecture checks inspect static source facts; runtime behavior, dynamic loading, and TypeScript assignability are not proven.",
  })) : [], server: {
    portsAndAdapters: selected ? mergePortGraphs(portGraphs) : mergePortGraphs([]), applications: appResults,
  } };
}
