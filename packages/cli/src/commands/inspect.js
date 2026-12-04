import { inspectRepositoryPath, previewRepositoryDecision } from "@repoatlas/analyzer";

import { applicationText, decisionPreviewText } from "#cli/presentation/decision-preview.js";
import { configurationFailure } from "#cli/presentation/diagnostics.js";
import { discoveryOverview } from "#cli/presentation/discovery-overview.js";
import { portsAndAdaptersText } from "#cli/presentation/ports-and-adapters.js";
import { writeJson } from "#cli/presentation/write-json.js";

function inspectionText(inspection) {
  const lines = [
    `RepoAtlas repository path inspection — ${inspection.status}`,
    `Path: ${inspection.path}`, `Owner: ${JSON.stringify(inspection.owner)}`,
    `Scope: ${JSON.stringify(inspection.scope)}`,
    `Profile: ${inspection.profile ? `${inspection.profile.id}@${inspection.profile.version}` : "none"}`,
    `Role: ${inspection.role ?? "unclassified"}; catalog module: ${inspection.module ?? "none"}`,
  ];
  if (inspection.existence) lines.push(`Existence: ${inspection.existence.exists ? "present" : "missing"} (${inspection.existence.kind})`);
  if (inspection.node) {
    lines.push(`Boundary: ${inspection.node.path}`);
    const presence = inspection.node.presence;
    lines.push(`${presence ? `Presence: ${presence}; kind` : "Kind"}: ${inspection.node.kind}`);
  }
  lines.push(...portsAndAdaptersText("Declared ports and adapters relations", inspection.portsAndAdapters));
  for (const application of inspection.ruleApplications) {
    lines.push(`Requirement: ${application.ruleId}; ${application.applicability}; enabled: ${application.controls.enabled}; owner: ${JSON.stringify(application.repositoryOwner)}`);
    lines.push(...applicationText(application));
  }
  for (const decision of inspection.context?.decisions ?? []) {
    lines.push(`Decision: ${decision.id}=${decision.value} (module: ${decision.module}; scope: ${decision.scope}; owner: ${decision.owner}; source: ${decision.source})`);
  }
  for (const preset of inspection.context?.presets ?? []) {
    lines.push(`Module preset: ${preset.module}=${preset.preset}@${preset.version} (${preset.scope}; ${preset.status})`);
    for (const deviation of preset.deviations ?? []) lines.push(`Preset deviation: ${deviation.id}=${deviation.value} (preset value: ${deviation.presetValue}; source: ${deviation.source})`);
  }
  for (const policy of inspection.context?.policies ?? []) lines.push(`Policy: ${policy.id} — ${policy.description}`);
  for (const review of inspection.context?.reviews ?? []) lines.push(`Review: ${review.label} — ${review.description}`);
  for (const decision of inspection.options?.decisions ?? []) {
    lines.push(`Options: ${decision.id} (module: ${decision.module}; scope: ${decision.scope}; affects: ${(decision.affects ?? []).join(", ")})`);
    if (inspection.server) lines.push(`  Current: ${decision.current.value} (${decision.current.source})`);
    for (const option of decision.options) lines.push(`  ${option.value}: ${option.available ? "available" : "unavailable"}${option.reasons?.length ? ` — ${option.reasons.map((reason) => `${reason.code}: ${reason.message}`).join("; ")}` : ""}`);
  }
  for (const preset of inspection.options?.presets ?? []) {
    lines.push(`Preset options: ${preset.module} (scope: ${preset.scope}; current: ${preset.current ? `${preset.current.preset}@${preset.current.version} (${preset.current.status})` : "not selected"})`);
    for (const option of preset.options) lines.push(`  ${option.value}@${option.version}: ${option.available ? "available" : "unavailable"}; maps ${Object.entries(option.decisions ?? {}).map(([id, value]) => `${id}=${value}`).join(", ")}`);
  }
  for (const extension of inspection.options?.extensions ?? []) {
    for (const option of extension.options) lines.push(`Extension option: ${extension.id}=${option.value}: ${option.available ? "available" : "unavailable"}${option.reasons?.length ? ` — ${option.reasons.map((reason) => `${reason.code}: ${reason.message}`).join("; ")}` : ""}`);
  }
  for (const rule of inspection.coverage?.rules ?? []) {
    lines.push(`Control: ${rule.ruleId} — ${rule.status}; configured: ${rule.configuration.enabled}; executor: ${rule.executors.map((executor) => executor.availability).join(", ") || "unavailable"}`);
  }
  for (const { effect, evaluation, relation } of inspection.policy?.effects ?? []) {
    lines.push(`Effect: ${effect.definitionId} (${relation}; ${evaluation.permission}) — ${evaluation.reason}`,
      `  Effective parameters: ${JSON.stringify(effect.parameters)}`);
    if (evaluation.presence) lines.push(`  Structure: ${evaluation.presence}`);
    for (const condition of evaluation.conditions) lines.push(`  Condition: ${condition.id} — ${condition.description}`);
    for (const origin of effect.origins) {
      if (origin.decision) lines.push(`  Cause: ${origin.parameter} (${origin.purpose}) ← ${origin.decision.id}=${origin.decision.value}; owner: ${origin.decision.owner}; source: ${origin.decision.source}`);
      else if (origin.catalog) lines.push(`  Cause: ${origin.parameter} (${origin.purpose}) ← catalog contract ${origin.catalog.id}; module: ${origin.catalog.module}`);
      else lines.push(`  Cause: ${origin.parameter} (${origin.purpose}) ← unresolved origin`);
    }
  }
  lines.push("Checks: not run; policies describe declared intent.");
  return lines.join("\n");
}

function pathSummary(command, inspection) {
  const view = discoveryOverview(command, inspection);
  const owner = view.owner;
  const lines = [
    `${view.path} — ${view.status}`,
    `Owner: ${[owner?.applicationId ?? owner?.packageId ?? owner?.workspaceId ?? owner?.kind, owner?.unitId].filter(Boolean).join(" / ") || "unassigned"}`,
  ];
  if (command === "options") {
    for (const choice of view.decisions) {
      lines.push(`${choice.id} = ${choice.current ?? "unset"}  (available: ${choice.available.join(", ") || "none"})`);
    }
    for (const extension of view.extensions) lines.push(`Extension ${extension.id}: ${extension.current ?? "unset"} (available: ${extension.available.join(", ") || "none"})`);
    for (const preset of view.presets) lines.push(`Preset ${preset.module}: ${preset.current ?? "unset"} (available: ${preset.available.join(", ") || "none"})`);
    lines.push("Inspect unavailable choices and their reasons with --select /options/decisions.");
  } else {
    if (view.boundaryPath) lines.push(`Boundary: ${view.boundaryPath}`);
    if (view.role) lines.push(`Role: ${view.role}`);
    if (view.node) lines.push(`Architecture node: ${view.node.path}${view.node.presence ? ` (${view.node.presence})` : ""}`);
    for (const decision of view.decisions) lines.push(`Decision: ${decision.id}=${decision.value}${decision.source ? ` (${decision.source})` : ""}`);
    if (view.rules.length) lines.push(`Related rules (${view.rules.length} of ${view.ruleCount}): ${view.rules.join(", ")}`);
    lines.push("Read applicability and configured controls with --select /ruleApplications.");
  }
  lines.push(`Checks: ${view.analysis?.status ?? "not-run"}.`);
  return lines.join("\n");
}

function previewArguments(forwarded) {
  const paths = [];
  const choices = {};
  for (let index = 0; index < forwarded.length; index += 1) {
    const argument = forwarded[index];
    if (!argument.startsWith("-")) { paths.push(argument); continue; }
    const [flag, inline] = argument.split(/=(.*)/s);
    if (!["--decision", "--value"].includes(flag)) throw new Error(`Unknown options preview flag ${flag}.`);
    const key = flag.slice(2);
    if (Object.hasOwn(choices, key)) throw new Error(`Duplicate options preview flag ${flag}.`);
    choices[key] = inline ?? forwarded[++index];
  }
  if (Object.keys(choices).length && (!choices.decision || !choices.value)) throw new Error("options preview requires both --decision <ID> and --value <OPTION>.");
  return { paths, ...choices };
}

export function runInspectCommand({ command = "inspect", root, repositoryRoot, forwarded, format = "json", full = false, write }) {
  const args = command === "options" ? previewArguments(forwarded) : { paths: forwarded };
  if (args.paths.length !== 1 || args.paths[0].startsWith("-")) {
    throw new Error(`Usage: repoatlas ${command} <path> [--format json|text]`);
  }
  let inspection;
  try {
    if (args.decision) {
      const preview = previewRepositoryDecision({ root, target: args.paths[0], decision: args.decision, value: args.value });
      if (format === "json") writeJson(write, preview);
      else write(decisionPreviewText(preview));
      return { ok: preview.status === "ready", command, diagnostics: [], errors: preview.conflicts, preview };
    }
    inspection = inspectRepositoryPath({ root, target: args.paths[0] });
  } catch (error) {
    if (error.stage !== "inspection") {
      return configurationFailure({ command, root: repositoryRoot, format,
        issues: [{ field: ".repoatlas/config.yaml", message: error.message }], write });
    }
    const errors = [{ stage: "inspection", code: error.code, message: error.message }];
    if (format === "json") writeJson(write, { apiVersion: "repoatlas.repository-path-inspection/v1", command, errors });
    else write(`ERROR ${error.code}\n${error.message}`);
    return { ok: false, command, diagnostics: [], errors };
  }
  if (format === "json") writeJson(write, inspection);
  else write(full ? inspectionText(inspection) : pathSummary(command, inspection));
  return { ok: true, command, diagnostics: [], errors: [], inspection };
}
