import { minimatch } from "minimatch";

import type { Executor, Owner } from "#src/features/analysis/domain/evidence-plan.types.js";

interface UiPolicyApplicationForExecution {
  id: string;
  ruleId: string;
  repositoryOwner: { kind: string; applicationId?: string; packageId?: string };
  target: { paths: readonly string[]; excludedPaths?: readonly string[] };
  controls: { enabled: boolean; exceptions?: readonly string[] };
}

type PolicyExecutionRecord = {
  executor: Executor;
  ruleId?: string;
  ruleApplicationId?: string;
  status: string;
  scope: { kind: string; paths: string[]; coverage: string; description: string };
  error?: { message: string; kind?: string } | string;
  owner?: Owner | string | null;
};
type OwnerIdentity = { kind: "application"; applicationId: string } | { kind: "package"; packageId: string };

function normalized(value: string) {
  return value.replaceAll("\\", "/").replace(/\/$/, "");
}

function inPolicyScope(file: string, policy: UiPolicyApplicationForExecution) {
  const candidate = normalized(file);
  const contains = (scope: string) => {
    const root = normalized(scope);
    return root === "." || candidate === root || candidate.startsWith(`${root}/`);
  };
  return policy.target.paths.some(contains) && !policy.target.excludedPaths?.some(contains);
}

function sameOwner(value: Owner | string | null | undefined, identity: OwnerIdentity) {
  if (!value || typeof value === "string") return false;
  return identity.kind === "application"
    ? value.kind !== "package" && value.applicationId === identity.applicationId
    : value.kind === "package" && value.packageId === identity.packageId;
}

function relative(root: string, file: string) {
  return file.startsWith(root) ? file.slice(root.length).replace(/^[/\\]/, "").replaceAll("\\", "/") : file.replaceAll("\\", "/");
}

/** Attach projected rule applications to lint records and record disabled, excepted or incomplete scopes. */
export function attachUiPolicyExecutionRecords({ records, policies, owner, ownerIdentity, files, root, ownerStatus, executorForRule }: {
  records: PolicyExecutionRecord[];
  policies: readonly UiPolicyApplicationForExecution[];
  owner: Owner;
  ownerIdentity: OwnerIdentity;
  files: readonly string[];
  root: string;
  ownerStatus?: string;
  executorForRule: (ruleId: string) => Executor | undefined;
}): PolicyExecutionRecord[] {
  const output = [...records];
  const relevant = policies.filter((policy) => ownerIdentity.kind === "application"
    ? ["application", "business-unit"].includes(policy.repositoryOwner.kind) && policy.repositoryOwner.applicationId === ownerIdentity.applicationId
    : policy.repositoryOwner.kind === "package" && policy.repositoryOwner.packageId === ownerIdentity.packageId);
  for (const policy of relevant) {
    const executor = executorForRule(policy.ruleId);
    if (!executor) continue;
    const scopedFiles = files.map((file) => relative(root, file)).filter((file) => inPolicyScope(file, policy) &&
      (policy.ruleId !== "TYPESCRIPT-008" || /\.(?:cts|mts|ts|tsx)$/i.test(file)));
    const excepted = policy.controls.enabled ? scopedFiles.filter((file) =>
      policy.controls.exceptions?.some((pattern) => minimatch(file, pattern, { dot: true }))) : [];
    const exceptedSet = new Set(excepted);
    const linkedPaths = new Set<string>();
    const next: PolicyExecutionRecord[] = [];
    for (const record of output) {
      const covered = record.ruleId === policy.ruleId && !record.ruleApplicationId && sameOwner(record.owner, ownerIdentity)
        ? record.scope.paths.filter((file) => inPolicyScope(file, policy)) : [];
      if (!Array.isArray(covered) || covered.length === 0) {
        next.push(record);
        continue;
      }
      const coveredSet = new Set(covered);
      const remaining = record.scope.paths.filter((file) => !coveredSet.has(file));
      if (remaining.length) next.push({ ...record, scope: { ...record.scope, paths: remaining } });
      const activePaths = policy.controls.enabled ? covered.filter((file) => !exceptedSet.has(file)) : [];
      if (activePaths.length) {
        activePaths.forEach((file) => linkedPaths.add(file));
        next.push({ ...record, ruleApplicationId: policy.id, scope: { ...record.scope, paths: activePaths } });
      }
    }
    output.splice(0, output.length, ...next);
    const executorIdentity = { provider: executor.provider, integration: executor.integration, rule: executor.rule };
    if (!policy.controls.enabled) {
      output.push({ executor: executorIdentity, ruleId: policy.ruleId, ruleApplicationId: policy.id, status: "disabled", owner,
        scope: { kind: "paths", paths: scopedFiles, coverage: "unknown", description: `Rule ${policy.ruleId} is disabled for this owner.` } });
      continue;
    }
    if (excepted.length) output.push({ executor: executorIdentity, ruleId: policy.ruleId, ruleApplicationId: policy.id, status: "excepted", owner,
      scope: { kind: "paths", paths: excepted, coverage: "unknown", description: `Rule ${policy.ruleId} is excepted for configured paths.` } });
    const uncovered = scopedFiles.filter((file) => !exceptedSet.has(file) && !linkedPaths.has(file));
    if (uncovered.length) {
      const status = ownerStatus === "disabled" ? "disabled" : ownerStatus === "not-selected" || ownerStatus === "command-excluded"
        ? "not-selected" : ownerStatus === "failed" || ownerStatus === "timed-out" ? "failed" : "unknown";
      output.push({ executor: executorIdentity, ruleId: policy.ruleId, ruleApplicationId: policy.id, status, owner,
        scope: { kind: "paths", paths: uncovered, coverage: "unknown", description: `Rule ${policy.ruleId} has no per-rule observation for this owner.` } });
    }
  }
  return output;
}
