const statusOrder = ["failed", "timed-out", "prerequisite-missing", "unsupported", "unknown", "completed", "disabled", "not-selected", "not-run"];
const compare = (left, right) => left.localeCompare(right, "en", { numeric: true });
const identity = (value) => JSON.stringify(Object.entries(value ?? {}).sort(([left], [right]) => compare(left, right)));
const executorIdentity = ({ provider, integration, rule, project, version }) => identity({ provider, integration, rule, project, version });
const outcome = (record) => `${record.status} (${record.scope.coverage})`;
const observed = (record) => record.status === "completed" && record.scope.coverage === "observed" && !record.error;

function ownerLabel(owner) {
  switch (owner?.kind) {
    case "repository": return "Repository";
    case "application": return `Application ${owner.applicationId}`;
    case "package": return `Package ${owner.packageId}`;
    case "business-unit": return `Application ${owner.applicationId} / unit ${owner.unitId}`;
    default: return owner?.kind ? `Owner ${owner.kind}` : "Owner not reported";
  }
}

function workspaceLabel(owner) {
  if (owner?.workspaceId) return `Workspace ${owner.workspaceId}`;
  return owner?.kind === "repository" ? "Repository" : "Workspace not reported";
}

function errorMessage(error) {
  if (!error) return "";
  if (typeof error === "string") return error;
  return [error.code, error.message, error.hint].filter((value) => typeof value === "string" && value)
    .join(": ") || JSON.stringify(error);
}

function executionGroups(records) {
  const groups = new Map();
  for (const record of records) {
    if (observed(record)) continue;
    const error = errorMessage(record.error);
    const description = record.scope.description ?? "";
    const key = JSON.stringify([identity(record.owner), executorIdentity(record.executor), outcome(record), description, error]);
    if (!groups.has(key)) groups.set(key, {
      owner: record.owner, executor: record.executor, outcome: outcome(record), status: record.status,
      description, error, count: 0, rules: new Set(), projects: new Set(), missingRuleId: false,
    });
    const group = groups.get(key);
    group.count += 1;
    if (record.ruleId) group.rules.add(record.ruleId);
    else group.missingRuleId = true;
    for (const project of record.scope.projects ?? []) group.projects.add(project);
    if (record.executor.project) group.projects.add(record.executor.project);
  }
  return [...groups.values()].sort((left, right) =>
    compare(workspaceLabel(left.owner), workspaceLabel(right.owner)) ||
    compare(ownerLabel(left.owner), ownerLabel(right.owner)) ||
    (statusOrder.indexOf(left.status) - statusOrder.indexOf(right.status)) ||
    compare(left.outcome, right.outcome) ||
    compare(executorIdentity(left.executor), executorIdentity(right.executor)) ||
    compare(left.description, right.description) || compare(left.error, right.error));
}

/** Text-only aggregation: completed execution never implies a clean diagnostic result. */
export function outputExecutionSummary({ records, write }) {
  if (!records.length) {
    write("Execution summary: 0 records.");
    return;
  }
  const counts = new Map();
  for (const record of records) counts.set(outcome(record), (counts.get(outcome(record)) ?? 0) + 1);
  const totals = [...counts.entries()].sort(([left], [right]) => {
    if (left === "completed (observed)") return -1;
    if (right === "completed (observed)") return 1;
    return compare(left, right);
  });
  write(`Execution summary (${records.length} records): ${totals.map(([status, count]) => `${status}: ${count}`).join("; ")}.`);
  write("Completed describes execution, not a clean result; observed coverage applies only to the recorded scope.");
  const groups = executionGroups(records);
  if (groups.length) {
    write("Other execution outcomes by workspace:");
    let workspace;
    for (const group of groups) {
      const label = workspaceLabel(group.owner);
      if (workspace !== label) {
        workspace = label;
        write(`  ${workspace}:`);
      }
      const rules = [...group.rules].sort(compare);
      if (group.missingRuleId) rules.push("rule ID not reported");
      write(`    ${ownerLabel(group.owner)} — ${group.outcome}; ${group.executor.provider}/${group.executor.rule}; ` +
        `${group.count} record${group.count === 1 ? "" : "s"}; rules: ${rules.join(", ")}.`);
      if (group.projects.size) write(`      Projects: ${[...group.projects].sort(compare).join(", ")}`);
      if (group.error) for (const line of group.error.split(/\r?\n/)) write(`      Error: ${line}`);
      else if (group.description && !["completed", "disabled", "not-selected", "not-run"].includes(group.status)) {
        for (const line of group.description.split(/\r?\n/)) write(`      Scope: ${line}`);
      }
    }
  }
  write("Full execution records, paths and scope descriptions are available with --format json.");
}
