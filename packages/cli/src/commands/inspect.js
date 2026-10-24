import { inspectRepositoryPath } from "@repoatlas/analyzer";
import { configurationFailure } from "#cli/presentation/diagnostics.js";

function inspectionText(inspection) {
  const { node, context } = inspection;
  const lines = [
    `RepoAtlas path inspection — ${inspection.status}`,
    `Repository root: ${inspection.root}`,
    `Path: ${inspection.path}`,
    `Existence: ${inspection.existence.exists ? "present" : "missing"} (${inspection.existence.kind})`,
    `Architecture: ${inspection.architecture ? `${inspection.architecture.profile} v${inspection.architecture.version ?? "unspecified"}` : "no profile"}`,
    "Checks: not run; policies below describe declared intent.",
  ];
  if (inspection.feature) lines.push(`Feature: ${inspection.feature.name} (${inspection.feature.path})`);
  if (node) {
    lines.push(`Boundary: ${node.path}`, `Role: ${node.role}`, `Module: ${node.module ?? node.role}`, node.description,
      `Presence: ${node.presence}; kind: ${node.kind}; open: ${node.open}; allow files: ${node.allowFiles}`);
    if (node.requirement) lines.push(`File requirement: ${node.requirement}`);
    for (const origin of node.provenance ?? []) {
      lines.push(`Origin: ${origin.kind} ${origin.id} (${origin.scope ?? "repository"}; ${origin.source ?? "blueprint"})`);
    }
    for (const decision of context.decisions) {
      lines.push(`Decision: ${decision.id}=${decision.value} (module: ${decision.module}; scope: ${decision.scope}; owner: ${decision.owner}; source: ${decision.source})`);
    }
    for (const profile of context.presets ?? []) {
      lines.push(`Module preset: ${profile.module}=${profile.preset}@${profile.version} (scope: ${profile.scope}; owner: ${profile.owner}; source: ${profile.source}; status: ${profile.status})`);
      for (const [id, value] of Object.entries(profile.decisions ?? {})) {
        lines.push(`Preset value: ${id}=${value}`);
      }
      for (const deviation of profile.deviations ?? []) {
        lines.push(`Preset deviation: ${deviation.id}=${deviation.value} (preset value: ${deviation.presetValue}; source: ${deviation.source})`);
      }
    }
    for (const policy of context.policies) lines.push(`Policy: ${policy.id} — ${policy.description}`);
    if (context.rules.length) lines.push(`Related rules: ${context.rules.join(", ")}`);
    for (const review of context.reviews) lines.push(`Review: ${review.label} — ${review.description}`);
    for (const decision of inspection.options?.decisions ?? []) {
      lines.push(`Options: ${decision.id} (module: ${decision.module}; scope: ${decision.scope}; affects: ${decision.affects.join(", ")})`);
      for (const option of decision.options) lines.push(`  ${option.value}: ${option.available ? "available" : "unavailable"}${option.reasons.length ? ` — ${option.reasons.map((reason) => `${reason.code}: ${reason.message}`).join("; ")}` : ""}`);
    }
    for (const profile of inspection.options?.presets ?? []) {
      const selected = profile.current
        ? `${profile.current.preset}@${profile.current.version} (${profile.current.status})`
        : "not selected";
      lines.push(`Preset options: ${profile.module} (scope: ${profile.scope}; current: ${selected})`);
      for (const option of profile.options) {
        const decisions = Object.entries(option.decisions ?? {}).map(([id, value]) => `${id}=${value}`).join(", ");
        lines.push(`  ${option.value}@${option.version}: ${option.available ? "available" : "unavailable"}${decisions ? `; maps ${decisions}` : ""}${option.requires?.length ? `; requires ${option.requires.join(", ")}` : ""}${option.reasons?.length ? ` — ${option.reasons.map((reason) => `${reason.code}: ${reason.message}`).join("; ")}` : ""}`);
      }
    }
    for (const extension of inspection.options?.extensions ?? []) {
      for (const option of extension.options) lines.push(`Extension option: ${extension.id}=${option.value}: ${option.available ? "available" : "unavailable"}${option.reasons.length ? ` — ${option.reasons.map((reason) => `${reason.code}: ${reason.message}`).join("; ")}` : ""}`);
    }
    for (const rule of inspection.coverage?.rules ?? []) {
      lines.push(`Control: ${rule.ruleId} — ${rule.status}; configured: ${rule.configuration.enabled}; executor: ${rule.executors.map((executor) => executor.availability).join(", ") || "unavailable"}`);
    }
  }
  for (const explanation of inspection.policy?.effects ?? []) {
    const { effect, evaluation, relation } = explanation;
    lines.push(`Effect: ${effect.definitionId} (${relation}; ${evaluation.permission}) — ${evaluation.reason}`,
      `  Effective parameters: ${JSON.stringify(effect.parameters)}`);
    if (evaluation.presence) lines.push(`  Structure: ${evaluation.presence}`);
    for (const condition of evaluation.conditions) lines.push(`  Condition: ${condition.id} — ${condition.description}`);
    for (const origin of effect.origins) {
      const decision = origin.decision;
      lines.push(`  Cause: ${origin.parameter} (${origin.purpose}) ← ${decision.id}=${decision.value}; owner: ${decision.owner}; source: ${decision.source}`);
    }
  }
  return lines.join("\n");
}

export function runInspectCommand({ command = "inspect", root, repositoryRoot, forwarded, format = "json", write }) {
  if (forwarded.length !== 1 || forwarded[0].startsWith("-")) {
    throw new Error(`Usage: repoatlas ${command} <path> [--format json|text]`);
  }
  let inspection;
  try {
    inspection = inspectRepositoryPath({ root, target: forwarded[0] });
  } catch (error) {
    if (error.stage !== "inspection") {
      return configurationFailure({ command, root: repositoryRoot, format,
        issues: [{ field: ".repoatlas/config.yaml", message: error.message }], write });
    }
    const errors = [{ stage: "inspection", code: error.code, message: error.message }];
    write(format === "json" ? JSON.stringify({ apiVersion: "repoatlas.path-inspection/v2", command, errors }) : `ERROR ${error.code}\n${error.message}`);
    return { ok: false, command, diagnostics: [], errors };
  }
  write(format === "json" ? JSON.stringify(inspection) : inspectionText(inspection));
  return { ok: true, command, diagnostics: [], errors: [], inspection };
}
