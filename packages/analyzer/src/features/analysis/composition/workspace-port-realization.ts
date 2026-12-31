import type { ProviderOutput, WorkspaceRecord } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import { evaluatePortRealization, type PortAdapterGraph, type LegacyPortBindingEntry, type PortRealizationOwner, type PortRealizationResult } from "#src/features/architecture/index.js";
import type { extensionRuleApplications } from "#src/features/architecture/inspection.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleExcepted } from "#src/features/rules/controls.js";
import { architectureMessages } from "#src/features/rules/index.js";

type Application = ReturnType<typeof extensionRuleApplications>[number];
const definitions = new Map(Object.values(architectureMessages)
  .filter(({ executors }) => executors.some(({ rule }) => rule === "port-realization"))
  .map((definition) => [definition.code, definition]));

interface PortRealizationOwnerInput {
  readonly owner: PortRealizationOwner;
  readonly repositoryOwner: Application["repositoryOwner"];
  readonly graph: PortAdapterGraph;
  readonly ruleApplications: readonly Application[];
  readonly boundary063Entries?: readonly LegacyPortBindingEntry[];
  readonly selected?: boolean;
  readonly fullCheck?: boolean;
}

interface PortRealizationOwnerOutput extends ProviderOutput {
  readonly result: PortRealizationResult;
}

function sameRepositoryOwner(left: Application["repositoryOwner"], right: unknown): boolean {
  if (!right || typeof right !== "object") return false;
  return JSON.stringify(repositoryOwnerKey(left)) === JSON.stringify(repositoryOwnerKey(right as Application["repositoryOwner"]));
}

function repositoryOwnerKey(owner: Application["repositoryOwner"]): readonly unknown[] {
  if (owner.kind === "business-unit") return [owner.kind, owner.applicationId, owner.unitId, owner.workspaceId];
  if (owner.kind === "application") return [owner.kind, owner.applicationId, owner.workspaceId];
  return [owner.kind, owner.packageId, owner.feature ?? null, owner.workspaceId];
}

function commonOwnerPath(paths: readonly string[]): string {
  if (!paths.length) return ".";
  const segments = paths.map((value) => value.split("/").filter(Boolean));
  const shared: string[] = [];
  for (const [index, segment] of (segments[0] ?? []).entries()) {
    if (segments.some((parts) => parts[index] !== segment)) break;
    shared.push(segment);
  }
  return shared.join("/") || ".";
}

function graphOwnerFor(graph: PortAdapterGraph, application: Application, ownerPath: string): string {
  const boundary = (graph.boundaries ?? []).find((item) => sameRepositoryOwner(application.repositoryOwner, item.repositoryOwner));
  if (boundary) return boundary.owner;
  const candidate = [
    ...(graph.portContracts ?? []).map(({ owner, file }) => ({ owner, file })),
    ...(graph.symbols ?? []).map(({ owner, file }) => ({ owner, file })),
    ...(graph.uses ?? []).map(({ owner, site }) => ({ owner, file: site.file })),
    ...(graph.bindings ?? []).map(({ owner, location }) => ({ owner, file: location.file })),
  ].find((item) => ownerPath === "." || item.file === ownerPath || item.file.startsWith(`${ownerPath}/`));
  if (candidate) return candidate.owner;
  if (application.repositoryOwner.kind === "business-unit") return application.repositoryOwner.unitId;
  if (application.repositoryOwner.kind === "package") return application.repositoryOwner.feature
    ? `package:${application.repositoryOwner.packageId}:feature:${application.repositoryOwner.feature}`
    : `package:${application.repositoryOwner.packageId}`;
  return "repository";
}

function record(application: Application, status: Parameters<typeof createExecutionRecord>[0]["status"],
  paths: readonly string[], coverage: "observed" | "unknown", description: string, evidence: unknown): WorkspaceRecord {
  const definition = definitions.get(application.ruleId);
  if (!definition) throw new TypeError(`Port realization has no registered definition for ${application.ruleId}.`);
  const executor = definition.executors.find(({ rule }) => rule === "port-realization");
  if (!executor) throw new TypeError(`Port realization executor is missing for ${application.ruleId}.`);
  return { owner: application.repositoryOwner,
    ...createExecutionRecord({ executor, ruleId: application.ruleId, ruleApplicationId: application.id, status,
      scope: { kind: "paths", paths: [...paths], coverage, description } }), evidence };
}

/** Adapt one normalized owner graph into native diagnostics and execution records. */
function checkWorkspacePortRealizationOwner(input: PortRealizationOwnerInput): PortRealizationOwnerOutput {
  const result = evaluatePortRealization({ owner: input.owner, graph: input.graph, boundary063Entries: input.boundary063Entries });
  const output: PortRealizationOwnerOutput = { diagnostics: [], errors: [], execution: [], unknown: [], result };
  for (const assessment of result.rules) {
    const application = input.ruleApplications.find(({ ruleId }) => ruleId === assessment.ruleId);
    if (!application) continue;
    const definition = definitions.get(assessment.ruleId)!;
    const evidence = { owner: input.repositoryOwner, ownerId: input.owner.id, ownerPath: input.owner.path,
      ruleApplicationId: application.id, origins: application.origins, assessment };
    if (input.selected === false) {
      output.execution.push(record(application, "not-selected", [], "unknown", "Port realization was not selected for this analysis.", evidence));
      continue;
    }
    if (!application.controls.enabled) {
      output.execution.push(record(application, "disabled", [], "unknown", `Rule ${application.ruleId} is disabled for this owner.`, evidence));
      continue;
    }
    if (application.applicability !== "applicable") {
      output.execution.push(record(application, "not-applicable", [], "unknown", `Port realization is ${application.applicability} for this owner.`, evidence));
      continue;
    }
    if (assessment.status === "not-applicable") {
      output.execution.push(record(application, "not-applicable", [], "unknown", assessment.reason ?? "No applicable port requirement was observed.", evidence));
      continue;
    }
    if (assessment.status === "unknown") {
      output.execution.push(record(application, "completed", assessment.paths, "unknown", assessment.reason ?? "Port evidence is incomplete.", evidence));
      if (input.fullCheck && application.controls.severity === "error") {
        output.unknown?.push({ workspaceId: input.repositoryOwner.workspaceId, rule: assessment.ruleId,
          repositoryOwner: input.repositoryOwner, path: assessment.paths[0] ?? input.owner.path,
          reason: assessment.reason ?? "Port evidence is incomplete.", evidence });
      }
      continue;
    }
    const findings = result.findings.filter(({ ruleId }) => ruleId === assessment.ruleId);
    const reportable = findings.filter(({ path }) => !isRuleExcepted({ [application.ruleId]: application.controls }, application.ruleId, path));
    if (reportable.length > 0) {
      const { provider, rule } = definition.executors.find(({ rule }) => rule === "port-realization")!;
      for (const finding of reportable) {
        const { path, line, column, ...fact } = finding;
        output.diagnostics.push(createDiagnostic({ ruleId: finding.ruleId,
          capability: definition.capability ?? "architecture.ports-and-adapters.realization",
          provider: { id: provider, rule }, severity: application.controls.severity,
          certainty: "static-approximation", message: `${definition.summary} ${finding.details}`,
          location: { file: path, ...(line !== undefined ? { line } : {}), ...(column !== undefined ? { column } : {}) },
          evidence: { ...evidence, finding: fact } }));
      }
    }
    const status = findings.length > 0 && reportable.length === 0 ? "excepted" : "completed";
    output.execution.push(record(application, status, assessment.paths, "observed",
      reportable[0]?.details ?? assessment.reason ?? `Observed ${assessment.evidence.length} port realization fact(s).`, evidence));
  }
  return output;
}

/** Adapt multiple owner-specific graphs without flattening owner identities or evidence. */
function checkWorkspacePortRealization(owners: readonly PortRealizationOwnerInput[]): ProviderOutput {
  const output: ProviderOutput = { diagnostics: [], errors: [], execution: [], unknown: [] };
  for (const input of owners) {
    const current = checkWorkspacePortRealizationOwner(input);
    output.diagnostics.push(...current.diagnostics);
    output.errors.push(...current.errors);
    output.execution.push(...current.execution);
    output.unknown?.push(...(current.unknown ?? []));
  }
  return output;
}

/** Resolve helper applications to graph owners once, then assess each owner's shared graph slice. */
export function checkWorkspacePortRealizationApplications({ graph, applications, boundary063Entries = [], selected = true, fullCheck = false }: {
  readonly graph: PortAdapterGraph;
  readonly applications: readonly Application[];
  readonly boundary063Entries?: readonly LegacyPortBindingEntry[];
  readonly selected?: boolean;
  readonly fullCheck?: boolean;
}): ProviderOutput {
  const grouped = Map.groupBy(applications.filter(({ extension }) => extension === "ports-and-adapters"), (application) =>
    JSON.stringify(repositoryOwnerKey(application.repositoryOwner)));
  const owners: PortRealizationOwnerInput[] = [...grouped.values()].map((ruleApplications) => {
    const application = ruleApplications[0];
    const ownerPath = commonOwnerPath(ruleApplications.flatMap(({ sourceRoots }) => sourceRoots));
    return { owner: { id: graphOwnerFor(graph, application, ownerPath), path: ownerPath }, repositoryOwner: application.repositoryOwner,
      graph, ruleApplications, boundary063Entries, selected, fullCheck };
  });
  return checkWorkspacePortRealization(owners);
}
