import { clipAnalysisText } from "#cli/presentation/analysis-preview.js";
import { isRecord } from "#cli/presentation/json-view.js";

interface WorkspaceOwner {
  kind: string;
  workspaceId?: string;
  applicationId?: string;
  unitId?: string;
  technicalId?: string;
  packageId?: string;
}
type Owner = WorkspaceOwner | string | null | undefined;
interface Workspace {
  nodes?: { id: string; owner?: WorkspaceOwner }[];
  files?: { path: string; workspaceId: string }[];
}
interface Executor {
  provider: string;
  integration?: string;
  rule: string;
  ruleId?: string;
  project?: string;
  version?: string;
}
export interface ExecutionRecord {
  owner?: Owner;
  executor: Executor;
  ruleId?: string;
  status: string;
  scope: { kind?: string; coverage: string; paths?: string[]; projects?: string[]; description?: string };
  error?: string | { code?: string; message?: string; hint?: string } | null;
}

function isOwner(value: unknown): value is WorkspaceOwner {
  return isRecord(value) && typeof value.kind === "string" &&
    ["workspaceId", "applicationId", "unitId", "technicalId", "packageId"].every(key => value[key] == null || typeof value[key] === "string");
}

export function isWorkspace(value: unknown): value is Workspace {
  return isRecord(value) &&
    (value.nodes == null || Array.isArray(value.nodes) && value.nodes.every((node: unknown) =>
      isRecord(node) && typeof node.id === "string" && (node.owner == null || isOwner(node.owner)))) &&
    (value.files == null || Array.isArray(value.files) && value.files.every((file: unknown) =>
      isRecord(file) && typeof file.path === "string" && typeof file.workspaceId === "string"));
}

export function isExecutionRecord(value: unknown): value is ExecutionRecord {
  if (!isRecord(value)) return false;
  const { status, executor, scope, owner, error } = value;
  return typeof status === "string" && (owner == null || typeof owner === "string" || isOwner(owner)) &&
    isRecord(executor) && typeof executor.provider === "string" && typeof executor.rule === "string" &&
    isRecord(scope) && typeof scope.coverage === "string" &&
    [scope.paths, scope.projects].every(items => items == null || Array.isArray(items) && items.every(item => typeof item === "string")) &&
    (error == null || typeof error === "string" || isRecord(error));
}

interface ExecutionOutput {
  records: readonly ExecutionRecord[];
  workspace?: Workspace | null;
  limit?: number;
  write: (message: string) => void;
}
interface Group {
  owner: Owner;
  executor: Executor;
  outcome: string;
  status: string;
  count: number;
  projects: Set<string>;
}

const statusOrder = ["failed", "timed-out", "cancelled", "prerequisite-missing", "unsupported", "unknown", "completed", "disabled", "not-selected", "not-run", "not-applicable"];
const compare = (left: string, right: string) => left.localeCompare(right, "en", { numeric: true });
const identity = (value: unknown) => JSON.stringify(Object.entries(value ?? {}).sort(([left], [right]) => compare(left, right)));
const executorIdentity = ({ provider, integration, rule, project, version }: Executor) => identity({ provider, integration, rule, project, version });
const outcome = (record: ExecutionRecord) => `${record.status} (${record.scope.coverage})`;
const observed = (record: ExecutionRecord) => record.status === "completed" && record.scope.coverage === "observed" && !record.error;
const workspaceOrder = (left: Group, right: Group) =>
  compare(workspaceLabel(left.owner), workspaceLabel(right.owner)) || compare(ownerLabel(left.owner), ownerLabel(right.owner));
const executionStatusOrder = (left: Group, right: Group) => statusOrder.indexOf(left.status) - statusOrder.indexOf(right.status);

export function executionOutcomeCounts(records: readonly ExecutionRecord[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const record of records) {
    const label = outcome(record);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts.entries()].sort(([left], [right]) => {
    if (left === "completed (observed)") return -1;
    if (right === "completed (observed)") return 1;
    return compare(left, right);
  });
}

function ownerLabel(owner: Owner) {
  if (typeof owner === "string") return owner;
  switch (owner?.kind) {
    case "repository": return "Repository";
    case "application": return `Application ${owner.applicationId}`;
    case "package": return `Package ${owner.packageId}`;
    case "technical": return `Technical ${owner.technicalId}`;
    case "business-unit": return `Application ${owner.applicationId} / unit ${owner.unitId}`;
    default: return owner?.kind ? `Owner ${owner.kind}` : "Owner not reported";
  }
}

function workspaceLabel(owner: Owner) {
  if (typeof owner === "string") return `Owner ${owner}`;
  if (owner?.workspaceId) return `Workspace ${owner.workspaceId}`;
  return owner?.kind === "repository" ? "Repository" : "Workspace not reported";
}

function executionOwners(workspace?: Workspace | null) {
  const references = new Map<string, WorkspaceOwner>();
  const workspaces = new Map<string, WorkspaceOwner>();
  for (const node of workspace?.nodes ?? []) {
    const owner = node.owner;
    if (!owner) continue;
    workspaces.set(node.id, owner);
    const reference = owner.kind === "repository" ? "repository"
      : `${owner.kind}:${owner.applicationId ?? owner.packageId ?? owner.technicalId ?? owner.workspaceId}`;
    references.set(reference, owner);
  }
  const files = new Map((workspace?.files ?? []).map((file) => [file.path, workspaces.get(file.workspaceId)]));
  return (record: ExecutionRecord) => {
    if (record.owner !== undefined && record.owner !== null) return typeof record.owner === "string" ? references.get(record.owner) ?? record.owner : record.owner;
    const paths = record.scope.paths ?? [];
    const owners = paths.map((file) => files.get(file));
    if (!owners.length || owners.some((owner) => !owner)) return undefined;
    return owners.every((owner) => identity(owner) === identity(owners[0])) ? owners[0] : undefined;
  };
}

/** Project every execution record, including clean and unexecuted checks, before diagnostics. */
export function outputAnalysisExecution({ records, workspace, limit = Infinity, write }: ExecutionOutput): void {
  const resolveOwner = executionOwners(workspace);
  const groups = new Map<string, Group & { paths: Set<string> }>();
  for (const record of records) {
    const owner = resolveOwner(record);
    const key = JSON.stringify([identity(owner), executorIdentity(record.executor), outcome(record)]);
    const group = groups.get(key) ?? { owner, executor: record.executor, outcome: outcome(record),
      status: record.status, count: 0, paths: new Set<string>(), projects: new Set<string>() };
    groups.set(key, group);
    group.count += 1;
    for (const file of record.scope.paths ?? []) group.paths.add(file);
    for (const project of record.scope.projects ?? []) group.projects.add(project);
    if (record.executor.project) group.projects.add(record.executor.project);
  }
  write(`Analysis execution (${records.length} records):`);
  write("Completed means the analysis ran, not that it passed; coverage and unexecuted statuses are shown explicitly.");
  const ordered = [...groups.values()].sort((left, right) =>
    (limit === Infinity ? 0 : executionStatusOrder(left, right)) || workspaceOrder(left, right) ||
    compare(executorIdentity(left.executor), executorIdentity(right.executor)) || compare(left.outcome, right.outcome));
  const row = limit === Infinity ? write : (message: string) => write(clipAnalysisText(message));
  let heading;
  for (const group of ordered.slice(0, limit)) {
    const owner = ownerLabel(group.owner);
    const workspaceName = workspaceLabel(group.owner);
    const label = owner === workspaceName ? owner : `${owner} (${workspaceName})`;
    if (heading !== label) {
      heading = label;
      row(`\n=== ${label} ===`);
    }
    const executor = group.executor;
    row(`  ${executor.provider}/${executor.rule}${executor.version ? `@${executor.version}` : ""} ` +
      `[${executor.integration ?? "integration not reported"}] — ${group.outcome}; ` +
      `${group.count} record${group.count === 1 ? "" : "s"}; ${group.paths.size} path${group.paths.size === 1 ? "" : "s"}.`);
    if (group.projects.size) row(`    Projects: ${[...group.projects].sort(compare).join(", ")}`);
  }
  if (groups.size > limit) {
    write(`Showing ${limit} of ${groups.size} execution groups. Use --select /execution/records to inspect the original records.`);
  }
}

function errorMessage(error: ExecutionRecord["error"]) {
  if (!error) return "";
  if (typeof error === "string") return error;
  return [error.code, error.message, error.hint].filter((value) => typeof value === "string" && value)
    .join(": ") || JSON.stringify(error);
}

function executionGroups(records: readonly ExecutionRecord[], prioritizeStatus: boolean) {
  const groups = new Map<string, Group & { error: string; description: string; rules: Set<string>; missingRuleId: boolean }>();
  for (const record of records) {
    if (observed(record)) continue;
    const error = errorMessage(record.error);
    const description = record.scope.description ?? "";
    const key = JSON.stringify([identity(record.owner), executorIdentity(record.executor), outcome(record), description, error]);
    const group = groups.get(key) ?? {
      owner: record.owner, executor: record.executor, outcome: outcome(record), status: record.status,
      description, error, count: 0, rules: new Set<string>(), projects: new Set<string>(), missingRuleId: false,
    };
    groups.set(key, group);
    group.count += 1;
    if (record.ruleId) group.rules.add(record.ruleId);
    else group.missingRuleId = true;
    for (const project of record.scope.projects ?? []) group.projects.add(project);
    if (record.executor.project) group.projects.add(record.executor.project);
  }
  return [...groups.values()].sort((left, right) =>
    (prioritizeStatus ? executionStatusOrder(left, right) : workspaceOrder(left, right)) ||
    (prioritizeStatus ? workspaceOrder(left, right) : executionStatusOrder(left, right)) ||
    compare(left.outcome, right.outcome) ||
    compare(executorIdentity(left.executor), executorIdentity(right.executor)) ||
    compare(left.description, right.description) || compare(left.error, right.error));
}

/** Text-only aggregation: completed execution never implies a clean diagnostic result. */
export function outputExecutionSummary({ records, write }: ExecutionOutput): void {
  if (!records.length) {
    write("Execution summary: 0 records.");
    return;
  }
  const totals = executionOutcomeCounts(records);
  write(`Execution summary (${records.length} records): ${totals.map(([status, count]) => `${status}: ${count}`).join("; ")}.`);
  write("Completed describes execution, not a clean result; observed coverage applies only to the recorded scope.");
}

export function outputOtherExecutionOutcomes({ records, limit = Infinity, write }: ExecutionOutput): void {
  if (!records.length) return;
  const groups = executionGroups(records, limit < Infinity);
  if (groups.length) {
    write("Other execution outcomes by workspace:");
    const row = limit === Infinity ? write : (message: string) => write(clipAnalysisText(message));
    let workspace;
    for (const group of groups.slice(0, limit)) {
      const label = workspaceLabel(group.owner);
      if (workspace !== label) {
        workspace = label;
        row(`  ${workspace}:`);
      }
      const rules = [...group.rules].sort(compare);
      if (group.missingRuleId) rules.push("rule ID not reported");
      row(`    ${ownerLabel(group.owner)} — ${group.outcome}; ${group.executor.provider}/${group.executor.rule}; ` +
        `${group.count} record${group.count === 1 ? "" : "s"}; rules: ${rules.join(", ")}.`);
      if (group.projects.size) row(`      Projects: ${[...group.projects].sort(compare).join(", ")}`);
      if (group.error) writeExecutionNote(group.error, "Error", limit, write);
      else if (group.description && !["completed", "disabled", "not-selected", "not-run"].includes(group.status)) {
        writeExecutionNote(group.description, "Scope", limit, write);
      }
    }
    if (groups.length > limit) write(`Showing ${limit} of ${groups.length} other execution outcomes.`);
  }
  write("Use --select /execution/records to inspect individual executions or --output FILE to save the full report.");
}

function writeExecutionNote(note: string, label: string, limit: number, write: ExecutionOutput["write"]) {
  if (limit === Infinity) {
    for (const line of note.split(/\r?\n/)) write(`      ${label}: ${line}`);
  } else write(`      ${label}: ${clipAnalysisText(note)}`);
}
