import { inspectRepositoryPath, previewRepositoryDecision } from "@monoatlas/analyzer";
import { previewRepositoryHttpRuntimeOptions, readRepositoryConfiguration } from "@monoatlas/analyzer/architecture";
import { readRepositoryConfig } from "@monoatlas/analyzer/config";

import type { CliResult, CommandOptions } from "#cli/cli-contract.types.js";
import { commandError } from "#cli/command-error.js";
import { applicationText, decisionPreviewText } from "#cli/presentation/decision-preview.js";
import { configurationFailure } from "#cli/presentation/diagnostics.js";
import { displayValue, inspectionOverview, optionsOverview } from "#cli/presentation/discovery-overview.js";
import { portsAndAdaptersText } from "#cli/presentation/ports-and-adapters.js";
import { writeJson } from "#cli/presentation/write-json.js";

interface OptionDefinition { options: Readonly<Record<string, { schema: { type?: string }; description: string }>> }

type Inspection = ReturnType<typeof inspectRepositoryPath>;

function inspectionHeaderText(inspection: Inspection) {
  const lines = [
    `MonoAtlas repository path inspection — ${inspection.status}`,
    `Path: ${inspection.path}`, `Owner: ${JSON.stringify(inspection.owner)}`,
    `Scope: ${JSON.stringify(inspection.scope)}`,
    `Profile: ${inspection.profile ? `${inspection.profile.id}@${inspection.profile.version}` : "none"}`,
    `Role: ${inspection.role ?? "unclassified"}; catalog module: ${inspection.module ?? "none"}`,
  ];
  if (inspection.existence) lines.push(`Existence: ${inspection.existence.exists ? "present" : "missing"} (${inspection.existence.kind})`);
  if (inspection.fileSelection) {
    const selection = inspection.fileSelection;
    lines.push(`File selection: ${selection.visible ? "included" : "excluded"}; reason: ${selection.reason}; tracked: ${selection.tracked === null ? "unknown" : selection.tracked ? "yes" : "no"}`);
    if (selection.rule) lines.push(`Selection rule: ${selection.rule.path}:${selection.rule.line} ${JSON.stringify(selection.rule.pattern)}`);
  }
  for (const limitation of inspection.selectionLimitations ?? []) lines.push(`Selection limitation: ${limitation}`);
  if (inspection.node) {
    lines.push(`Boundary: ${inspection.node.path}`);
    const presence = "presence" in inspection.node ? inspection.node.presence : undefined;
    lines.push(`${presence ? `Presence: ${presence}; kind` : "Kind"}: ${inspection.node.kind}`);
  }
  return lines;
}

function inspectionContextText(inspection: Inspection) {
  const lines = [...portsAndAdaptersText("Declared ports and adapters relations", inspection.portsAndAdapters)];
  for (const application of inspection.ruleApplications) {
    lines.push(`Requirement: ${application.ruleId}; ${application.applicability}; enabled: ${application.controls.enabled}; owner: ${JSON.stringify(application.repositoryOwner)}`);
    lines.push(...applicationText(application));
  }
  for (const decision of inspection.context?.decisions ?? []) {
    lines.push(`Decision: ${displayValue(decision.id)}=${displayValue(decision.value)} (module: ${decision.module}; scope: ${decision.scope}; owner: ${decision.owner}; source: ${displayValue(decision.source)})`);
  }
  for (const preset of inspection.context?.presets ?? []) {
    lines.push(`Module preset: ${displayValue(preset.module)}=${preset.preset}@${preset.version} (${preset.scope}; ${preset.status})`);
    for (const deviation of preset.deviations ?? []) lines.push(`Preset deviation: ${deviation.id}=${displayValue(deviation.value)} (preset value: ${displayValue(deviation.presetValue)}; source: ${deviation.source})`);
  }
  for (const policy of inspection.context?.policies ?? []) lines.push(`Policy: ${policy.id} — ${policy.description}`);
  for (const review of inspection.context?.reviews ?? []) lines.push(`Review: ${review.label} — ${review.description}`);
  return lines;
}

function inspectionOptionsText(inspection: Inspection) {
  const lines: string[] = [];
  for (const decision of inspection.options?.decisions ?? []) {
    lines.push(`Options: ${displayValue(decision.id)} (module: ${decision.module}; scope: ${decision.scope}; affects: ${(decision.affects ?? []).join(", ")})`);
    if (inspection.server || inspection.package) lines.push(`  Current: ${displayValue(decision.current.value)} (${decision.current.source})`);
    for (const option of decision.options) lines.push(`  ${displayValue(option.value)}: ${option.available ? "available" : "unavailable"}${option.reasons?.length ? ` — ${option.reasons.map((reason) => `${reason.code}: ${reason.message}`).join("; ")}` : ""}`);
  }
  const presetOptions = inspection.options && "presets" in inspection.options ? inspection.options.presets : undefined;
  for (const preset of presetOptions ?? []) {
    lines.push(`Preset options: ${displayValue(preset.module)} (scope: ${preset.scope}; current: ${preset.current ? `${preset.current.preset}@${preset.current.version} (${preset.current.status})` : "not selected"})`);
    for (const option of preset.options) lines.push(`  ${displayValue(option.value)}@${option.version}: ${option.available ? "available" : "unavailable"}; maps ${Object.entries(option.decisions ?? {}).map(([id, value]) => `${id}=${displayValue(value)}`).join(", ")}`);
  }
  const extensionOptions = inspection.options && "extensions" in inspection.options ? inspection.options.extensions : undefined;
  for (const extension of extensionOptions ?? []) {
    for (const option of extension.options) lines.push(`Extension option: ${displayValue(extension.id)}=${displayValue(option.value)}: ${option.available ? "available" : "unavailable"}${option.reasons?.length ? ` — ${option.reasons.map((reason) => `${reason.code}: ${reason.message}`).join("; ")}` : ""}`);
  }
  if (inspection.portableOptions) {
    const portable = inspection.portableOptions;
    lines.push(`Portable architecture: ${portable.profile}; layout: ${portable.layout}; current: ${portable.current ? "declared" : "not declared"}`);
    if (portable.issue) lines.push(`Portable selection issue: ${portable.issue}`);
    for (const extension of portable.extensions) {
      lines.push(`Portable extension: ${extension.id}=${extension.current ? "on" : "off"}`);
      for (const option of extension.options) lines.push(`  ${option.value ? "on" : "off"}: ${option.available ? "available" : "unavailable"}${option.reasons.length ? ` — ${option.reasons.map((reason) => reason.message).join("; ")}` : ""}`);
    }
    for (const decision of portable.decisions) {
      lines.push(`Portable decision: ${decision.id}=${decision.current} (module: ${decision.module})`);
      for (const option of decision.options) lines.push(`  ${option.value}: ${option.available ? "available" : "unavailable"}${option.reasons.length ? ` — ${option.reasons.map((reason) => reason.message).join("; ")}` : ""}`);
    }
    if (portable.sourceRoots.required) lines.push(`Portable source roots: ${portable.sourceRoots.current.join(", ") || "not declared"}${portable.sourceRoots.reason ? ` — ${portable.sourceRoots.reason}` : ""}`);
  }
  return lines;
}

function inspectionCoverageText(inspection: Inspection) {
  const lines: string[] = [];
  for (const rule of inspection.coverage?.rules ?? []) {
    lines.push(`Control: ${rule.ruleId} — ${rule.status}; configured: ${rule.configuration.enabled}; executor: ${rule.executors.map((executor) => executor.availability).join(", ") || "unavailable"}`);
    for (const application of rule.applications ?? []) {
      lines.push(`  Application: ${application.id}; owner: ${application.owner}; scope: ${application.scope}; applicability: ${application.applicability}; assessment: ${application.assessmentStatus}`);
      lines.push(`    Target paths: ${application.target.paths.join(", ") || "none"}${application.target.excludedPaths?.length
        ? `; excluded: ${application.target.excludedPaths.join(", ")}` : ""}`);
      if (application.assessmentStatus === "not-run") lines.push("    Assessment: no persisted run record was supplied.");
      if (application.assessmentStatus === "not-in-run") lines.push("    Assessment: application is absent from the supplied run record.");
      if (application.assessmentStatus === "incomplete") lines.push("    Assessment: run evidence is incomplete.");
      lines.push(...coverageObligationsText(application.obligations ?? []));
    }
  }
  return lines;
}

type CoverageRule = NonNullable<Inspection["coverage"]>["rules"][number];
type CoverageApplication = NonNullable<CoverageRule["applications"]>[number];
type CoverageObligation = NonNullable<CoverageApplication["obligations"]>[number];
type CoverageBinding = CoverageObligation["bindings"][number];

function coverageObligationsText(obligations: NonNullable<CoverageApplication["obligations"]>) {
  const lines: string[] = [];
  for (const obligation of obligations) {
    lines.push(`    Obligation: ${obligation.workspaceRoot ?? obligation.kind}; selection: ${obligation.selection ?? "none"}; verdict: ${obligation.assessment?.verdict ?? "no assessment"}`);
    if (obligation.assessment?.gaps.length) lines.push(`      Gaps: ${obligation.assessment.gaps.join(", ")}`);
    for (const binding of obligation.bindings) lines.push(...coverageBindingText(binding));
  }
  return lines;
}

function coverageBindingText(binding: CoverageBinding) {
  const lines = [`      Binding: ${binding.executor.provider}/${binding.executor.integration}/${binding.executor.rule}; selected: ${binding.selected ?? "unknown"}; enabled: ${binding.enabled}; available: ${binding.available ?? "unknown"}${binding.reason ? `; reason: ${binding.reason}` : ""}`];
  for (const evidence of binding.evidence) {
    lines.push(`        Evidence: ${evidence.status}; freshness: ${evidence.freshness}; recognized: ${evidence.recognized.join(", ") || "none"}; covered: ${evidence.covered.join(", ") || "none"}`);
    for (const finding of evidence.findings) if (finding.exception) lines.push(`          Exception: ${finding.exception}`);
  }
  return lines;
}

function inspectionPolicyText(inspection: Inspection) {
  const lines: string[] = [];
  for (const { effect, evaluation, relation } of inspection.policy?.effects ?? []) {
    lines.push(`Effect: ${effect.definitionId} (${relation}; ${evaluation.permission}) — ${evaluation.reason}`,
      `  Effective parameters: ${JSON.stringify(effect.parameters)}`);
    if (evaluation.presence) lines.push(`  Structure: ${evaluation.presence}`);
    for (const condition of evaluation.conditions) lines.push(`  Condition: ${condition.id} — ${condition.description}`);
    for (const origin of effect.origins) {
      if (origin.decision) lines.push(`  Cause: ${origin.parameter} (${origin.purpose}) ← ${origin.decision.id}=${displayValue(origin.decision.value)}; owner: ${origin.decision.owner}; source: ${origin.decision.source}`);
      else if (origin.catalog) lines.push(`  Cause: ${origin.parameter} (${origin.purpose}) ← catalog contract ${origin.catalog.id}; module: ${origin.catalog.module}`);
      else lines.push(`  Cause: ${origin.parameter} (${origin.purpose}) ← unresolved origin`);
    }
  }
  return lines;
}

function inspectionText(inspection: Inspection) {
  return [
    ...inspectionHeaderText(inspection),
    ...inspectionContextText(inspection),
    ...inspectionOptionsText(inspection),
    ...inspectionCoverageText(inspection),
    ...inspectionPolicyText(inspection),
    "Checks: not run; policies describe declared intent.",
  ].join("\n");
}

function pathSummary(command: string, inspection: Inspection) {
  const owner = inspection.owner;
  const qualifiedOwner = owner?.kind === "application"
    ? `application:${owner.applicationId}`
    : owner?.kind === "package" ? `package:${owner.packageId}`
      : owner?.kind === "business-unit" ? `application:${owner.applicationId} / ${owner.unitId}`
        : owner?.kind;
  const lines = [
    `${inspection.path} — ${inspection.status}`,
    `Owner: ${qualifiedOwner || "unassigned"}`,
  ];
  if (inspection.fileSelection) {
    const selection = inspection.fileSelection;
    lines.push(`File selection: ${selection.visible ? "included" : "excluded"} (${selection.reason}; tracked: ${selection.tracked === null ? "unknown" : selection.tracked ? "yes" : "no"})`);
    if (selection.rule) lines.push(`Selection rule: ${selection.rule.path}:${selection.rule.line} ${JSON.stringify(selection.rule.pattern)}`);
  }
  for (const limitation of inspection.selectionLimitations ?? []) lines.push(`Selection limitation: ${limitation}`);
  if (command === "options") {
    const view = optionsOverview({ ...inspection });
    for (const choice of view.decisions) {
      lines.push(`${displayValue(choice.id)} = ${displayValue(choice.current ?? "unset")}  (available: ${choice.available.join(", ") || "none"})`);
    }
    for (const extension of view.extensions) lines.push(`Extension ${displayValue(extension.id)}: ${displayValue(extension.current ?? "unset")} (available: ${extension.available.join(", ") || "none"})`);
    for (const preset of view.presets) lines.push(`Preset ${displayValue(preset.module)}: ${preset.current ?? "unset"} (available: ${preset.available.join(", ") || "none"})`);
    if (inspection.portableOptions) {
      const portable = inspection.portableOptions;
      lines.push(`Portable architecture (${portable.profile}; ${portable.layout}): ${portable.issue ?? (portable.current ? "valid" : "not declared")}`);
      for (const extension of portable.extensions) lines.push(`Portable ${extension.id}: ${extension.current ? "on" : "off"} (available: ${extension.options.filter((option) => option.available).map((option) => option.value ? "on" : "off").join(", ") || "none"})`);
      for (const decision of portable.decisions) lines.push(`Portable ${decision.id}: ${decision.current} (available: ${decision.options.filter((option) => option.available).map((option) => option.value).join(", ") || "none"})`);
      if (portable.sourceRoots.required) lines.push(`Portable source roots: ${portable.sourceRoots.current.join(", ") || "not declared"}`);
    }
    lines.push("Inspect unavailable choices and their reasons with --select /options/decisions.");
  } else {
    const view = inspectionOverview({ ...inspection });
    if (view.boundaryPath) lines.push(`Boundary: ${displayValue(view.boundaryPath)}`);
    if (view.role) lines.push(`Role: ${displayValue(view.role)}`);
    if (view.node) lines.push(`Architecture node: ${displayValue(view.node.path)}${view.node.presence ? ` (${displayValue(view.node.presence)})` : ""}`);
    for (const decision of view.decisions) lines.push(`Decision: ${displayValue(decision.id)}=${displayValue(decision.value)}${decision.source ? ` (${displayValue(decision.source)})` : ""}`);
    if (view.rules.length) lines.push(`Related rules (${view.rules.length} of ${view.ruleCount}): ${view.rules.join(", ")}`);
    lines.push("Read applicability and configured controls with --select /ruleApplications.");
  }
  lines.push(`Checks: ${inspection.analysis?.status ?? "not-run"}.`);
  return lines.join("\n");
}

function previewArguments(forwarded: string[]) {
  const paths = [];
  const choices: Partial<Record<"decision" | "value" | "owner" | "set", string>> = {};
  for (let index = 0; index < forwarded.length; index += 1) {
    const argument = forwarded[index];
    if (!argument.startsWith("-")) { paths.push(argument); continue; }
    const [flag, inline] = argument.split(/=(.*)/s);
    const key = flag.slice(2);
    if (!flag.startsWith("--") || (key !== "decision" && key !== "value" && key !== "owner" && key !== "set")) throw new Error(`Unknown options preview flag ${flag}.`);
    if (Object.hasOwn(choices, key)) throw new Error(`Duplicate options preview flag ${flag}.`);
    choices[key] = inline ?? forwarded[++index];
  }
  if ((choices.decision || choices.value) && (!choices.decision || !choices.value)) throw new Error("options preview requires both --decision <ID> and --value <OPTION>.");
  if (choices.owner && choices.decision) throw new Error("--owner and --decision cannot be combined.");
  if (choices.set && !choices.owner) throw new Error("--set requires --owner application:<id> for an HTTP server.");
  if (choices.owner && paths.length) throw new Error("--owner cannot be combined with a path.");
  if (choices.owner && !/^(application|package):[a-zA-Z0-9._-]+$/.test(choices.owner)) {
    throw new Error("--owner requires application:<id> or package:<id>, for example application:api or package:contracts.");
  }
  return { paths, ...choices };
}

function parseHttpOptionAssignment(value: string) {
  const separator = value.indexOf("=");
  if (separator <= 0) throw new Error("--set requires OPTION=JSON, for example --set rate-limit='{\"max\":100,\"timeWindowMs\":60000}'.");
  const id = value.slice(0, separator);
  let setting: unknown;
  try { setting = JSON.parse(value.slice(separator + 1)); }
  catch { throw new Error(`--set ${id} must use a valid JSON value.`); }
  return { id, setting };
}

function disabledHttpOptions(definition: OptionDefinition) {
  return Object.fromEntries(Object.entries(definition.options).map(([id, option]) => [id, option.schema.type === "boolean" ? false : null]));
}

function httpRuntimeOptionsResult(state: { parsed: Parameters<typeof previewRepositoryHttpRuntimeOptions>[0] }, owner: string,
  assignment: ReturnType<typeof parseHttpOptionAssignment> | null, inspection: Inspection) {
  const applicationId = owner.slice("application:".length);
  const optionConfig = inspection.options;
  const runtimeOptions = optionConfig && "options" in optionConfig ? optionConfig.options : undefined;
  const runtime = runtimeOptions && "httpRuntime" in runtimeOptions ? runtimeOptions.httpRuntime : undefined;
  if (!runtime) throw new Error(`Application owner ${owner} has no HTTP runtime option reference.`);
  const { definition } = runtime;
  const disabled = disabledHttpOptions(definition);
  const declared: Record<string, unknown> = runtime.current ?? {};
  const before = runtime.current ?? disabled;
  if (!assignment) {
    return { apiVersion: "monoatlas.http-runtime-options/v1", owner: { kind: "application", id: applicationId },
      definition, disabledDefaults: disabled, http: runtime.source === "application-declaration" ? "enabled" : "disabled",
      current: declared, preview: null };
  }
  if (runtime.source !== "application-declaration") {
    throw new Error(`Application owner ${owner} has HTTP disabled. Plan an HTTP architecture change before configuring runtime options.`);
  }
  if (!Object.hasOwn(definition.options, assignment.id)) {
    throw new Error(`Unknown HTTP runtime option ${assignment.id}. Choose ${Object.keys(definition.options).join(", ")}.`);
  }
  const after = { ...before, [assignment.id]: assignment.setting };
  const preview = previewRepositoryHttpRuntimeOptions(state.parsed, applicationId, after);
  return { apiVersion: "monoatlas.http-runtime-options/v1", owner: { kind: "application", id: applicationId },
    definition, disabledDefaults: disabled, http: "enabled", current: declared, proposed: after, preview };
}

function repositoryOwnerOptionsResult(repositoryRoot: string, owner: string, assignment: ReturnType<typeof parseHttpOptionAssignment> | null) {
  const { parsed } = readRepositoryConfig(repositoryRoot);
  if (parsed === undefined) throw new Error("No .monoatlas/config.yaml exists to inspect.");
  const state = { parsed: readRepositoryConfiguration(parsed) };
  const [kind, id] = owner.split(":");
  if (kind === "application") {
    const application = state.parsed.applications?.[id];
    if (!application) throw new Error(`Application owner ${owner} is not declared in .monoatlas/config.yaml.`);
    if (application.profile?.id === "node-server") {
      const workspace = state.parsed.workspaces?.[application.workspaceId];
      if (!workspace?.root) throw new Error(`Application owner ${owner} has no declared workspace root.`);
      const inspection = inspectRepositoryPath({ root: repositoryRoot, target: workspace.root });
      return { type: "http-runtime-options" as const, result: {
        ...httpRuntimeOptionsResult({ parsed: state.parsed }, owner, assignment, inspection),
        ...(inspection.ownerChoices ? { ownerChoices: inspection.ownerChoices } : {}),
      } };
    }
    if (application.profile?.id !== "react-client") {
      throw new Error(`Application owner ${owner} has unsupported profile ${displayValue(application.profile?.id ?? "unknown")}.`);
    }
    if (assignment) throw new Error(`--set is only supported for HTTP server options; ${owner} is a React client.`);
    const workspace = state.parsed.workspaces?.[application.workspaceId];
    if (!workspace?.root) throw new Error(`Application owner ${owner} has no declared workspace root.`);
    return { type: "repository-inspection" as const, result: inspectRepositoryPath({ root: repositoryRoot, target: workspace.root }) };
  }

  const pkg = state.parsed.packages?.[id];
  if (!pkg) throw new Error(`Package owner ${owner} is not declared in .monoatlas/config.yaml.`);
  if (assignment) throw new Error(`--set is only supported for HTTP server options; ${owner} is a package.`);
  const workspace = state.parsed.workspaces?.[pkg.workspaceId];
  if (!workspace?.root) throw new Error(`Package owner ${owner} has no declared workspace root.`);
  return { type: "repository-inspection" as const, result: inspectRepositoryPath({ root: repositoryRoot, target: workspace.root }) };
}

function httpRuntimeOptionsText(result: ReturnType<typeof httpRuntimeOptionsResult> & {
  ownerChoices?: NonNullable<Inspection["ownerChoices"]>;
}) {
  const owner = `${result.owner.kind}:${result.owner.id}`;
  const lines = [`HTTP runtime options — ${owner}`];
  if (result.ownerChoices) {
    lines.push("Owner architecture choices:");
    for (const choice of result.ownerChoices.choices ?? []) {
      lines.push(`  ${choice.kind} ${displayValue(choice.id)}: ${JSON.stringify(choice.value)} (${choice.path})`);
    }
  }
  lines.push(`HTTP: ${result.http}`);
  for (const [id, option] of Object.entries(result.definition.options)) {
    const current = Object.hasOwn(result.current, id) ? JSON.stringify(result.current[id]) : "unset";
    const description = option && typeof option === "object" && "description" in option && typeof option.description === "string"
      ? option.description : "Runtime option";
    lines.push(`${id}: ${current} — ${description}`);
  }
  const disabled = Object.entries(result.definition.options).filter(([id]) =>
    !Object.hasOwn(result.current, id) || result.current[id] === null || result.current[id] === false).map(([id]) => id);
  if (disabled.length) lines.push(`Disabled options: ${disabled.join(", ")}`);
  if (result.preview) {
    lines.push(`Preview: ${result.preview.issues.length ? "invalid" : "ready"}`);
    for (const change of result.preview.changes) lines.push(`${change.id}: ${JSON.stringify(change.before)} -> ${JSON.stringify(change.after)}`);
    for (const issue of result.preview.issues) lines.push(`ERROR ${issue.code}: ${issue.field}: ${issue.message}`);
    if (result.preview.target) {
      lines.push(`Target owner: ${JSON.stringify(result.preview.target.owner)}`);
      lines.push(`Expected entry: ${result.preview.target.entry}`);
      if (result.preview.target.manifest) lines.push(`Expected manifest: ${result.preview.target.manifest}`);
    }
    const applications = result.preview.ruleApplications;
    if (applications) {
      for (const status of ["enable", "disable", "change"] as const) {
        for (const item of applications[status]) {
          const effective = "after" in item ? item.after ?? item.before : undefined;
          lines.push(`Rule ${status}: ${item.ruleId} — parameters ${JSON.stringify(effective?.parameters ?? {})}`);
        }
      }
      if (applications.unresolved.length) lines.push(`Rule applications unresolved: ${applications.unresolved.map(({ ruleId }) => ruleId).join(", ")}`);
    }
  }
  return lines.join("\n");
}

export function runInspectCommand({ command = "inspect", root, repositoryRoot, forwarded, format = "json", full = false, write }: CommandOptions & { command?: string; repositoryRoot: string; full?: boolean }): CliResult & Record<string, unknown> {
  const args: ReturnType<typeof previewArguments> = command === "options" ? previewArguments(forwarded) : { paths: forwarded };
  if (args.owner) {
    try {
      const assignment = args.set ? parseHttpOptionAssignment(args.set) : null;
      const { type, result } = repositoryOwnerOptionsResult(repositoryRoot, args.owner, assignment);
      if (type === "http-runtime-options") {
        if (format === "json") writeJson(write, result);
        else write(httpRuntimeOptionsText(result));
        return { ok: result.preview ? result.preview.issues.length === 0 : true, command, diagnostics: [], errors: result.preview?.issues ?? [], options: result };
      }
      if (format === "json") writeJson(write, result);
      else write(full ? inspectionText(result) : pathSummary(command, result));
      return { ok: true, command, diagnostics: [], errors: [], inspection: result };
    } catch (error) {
      const errors = [{ stage: "inspection", code: "HTTP_OPTION_INSPECTION_ERROR", message: error instanceof Error ? error.message : String(error) }];
      if (format === "json") writeJson(write, { apiVersion: "monoatlas.http-runtime-options/v1", command, errors });
      else write(`ERROR ${errors[0].code}\n${errors[0].message}`);
      return { ok: false, command, diagnostics: [], errors };
    }
  }
  const target = args.paths[0];
  if (args.paths.length !== 1 || target === undefined || target.startsWith("-")) {
    throw new Error(`Usage: matlas ${command} <path> [--format json|text]`);
  }
  let inspection;
  try {
    if (args.decision && args.value !== undefined) {
      const preview = previewRepositoryDecision({ root, target, decision: args.decision, value: args.value });
      if (format === "json") writeJson(write, preview);
      else write(decisionPreviewText(preview));
      return { ok: preview.status === "ready", command, diagnostics: [], errors: preview.conflicts, preview };
    }
    if (args.decision) throw new Error("A decision value is required.");
    inspection = inspectRepositoryPath({ root, target });
  } catch (error) {
    if (!(error instanceof Error && "stage" in error && error.stage === "inspection")) {
      return configurationFailure({ command, root: repositoryRoot, format,
        issues: [{ field: ".monoatlas/config.yaml", message: error instanceof Error ? error.message : String(error) }], write });
    }
    const errors = [{ stage: "inspection", ...commandError(error, "INSPECTION_ERROR") }];
    if (format === "json") writeJson(write, { apiVersion: "monoatlas.repository-path-inspection/v1", command, errors });
    else write(`ERROR ${errors[0].code}\n${error.message}`);
    return { ok: false, command, diagnostics: [], errors };
  }
  if (format === "json") writeJson(write, inspection);
  else write(full ? inspectionText(inspection) : pathSummary(command, inspection));
  return { ok: true, command, diagnostics: [], errors: [], inspection };
}
