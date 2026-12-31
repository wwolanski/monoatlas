import fs from "node:fs";
import path from "node:path";

import { type RuleArchitectureMetadata, getRuleArchitectureMetadata, getRuleGuide } from "@monoatlas/analyzer/architecture";
import { inspectEslintRule } from "@monoatlas/analyzer/eslint";
import {
  collectRuleDefinitions,
  formatRuleInspection,
  getRuleCatalogGroup,
  inspectRule,
  lintMessageRegistry,
  mergeRuleRegistries,
} from "@monoatlas/analyzer/registry";
import { loadWorkspaceCustomization } from "@monoatlas/analyzer/workspace";

import type { CommandOptions } from "#cli/cli-contract.types.js";
import { writeJson } from "#cli/presentation/write-json.js";

interface CommandResult { ok: boolean; command: string; diagnostics: unknown[]; errors: unknown[]; [key: string]: unknown }

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

type Decision = NonNullable<RuleArchitectureMetadata["effects"][number]["inputs"][number]["decision"]>;
type RuleRegistry = ReturnType<typeof mergeRuleRegistries>;

function candidateRequirements(decision: Decision) {
  return decision.options.flatMap((option) => {
    const requires = [];
    if (option.requires) requires.push(`extensions ${[option.requires].flat().join(", ")}`);
    if (option.requiresNodes?.length) requires.push(`nodes ${option.requiresNodes.join(", ")}`);
    if (option.requiresLayers?.length) requires.push(`layers ${option.requiresLayers.join(", ")}`);
    for (const [id, values] of Object.entries(option.requiresDecisions ?? {})) requires.push(`${id}=${values.join("|")}`);
    return requires.length ? [`    If candidate ${decision.id}=${option.value} is selected: require ${requires.join(", ")}.`] : [];
  });
}

function ruleInspectionText(inspection: ReturnType<typeof inspectRule>, architecture?: RuleArchitectureMetadata) {
  const { rule } = inspection;
  const formatted = formatRuleInspection(inspection);
  const lines = [formatted];
  for (const detail of [`Reason: ${rule.reason}`, `Fix: ${rule.fix}`]) {
    if (!formatted.includes(detail)) lines.push(detail);
  }
  lines.push(`Resolved parameter schema: ${JSON.stringify(rule.parametersSchema)}`);
  if (!architecture) return lines.join("\n");
  const related = getRuleGuide().find(entry => entry.code === rule.id)?.relatedRules;
  if (related?.length) lines.push(`Related requirements: ${related.join(", ")}. Check the file with matlas context PATH.`);
  lines.push(
    "Application conditions (static dependencies; effective activation requires path inspection):",
    `Architecture support: ${architecture.status} — ${architecture.reason}`,
    `Projection: ${architecture.projection.support} — ${architecture.projection.reason}`,
  );
  if (architecture.httpOption) {
    const option = architecture.httpOption;
    const executors = inspection.rule.executors.map(({ provider, integration, rule }) => `${provider}/${integration}/${rule}`).join(", ") || "unavailable";
    const facts = inspection.configuration.inputs.filter(({ role }) => role === "checker-facts").map(({ path }) => path);
    lines.push(
      `HTTP runtime option: ${option.id}; module: ${option.module}; scope: ${option.scope}; path: ${option.path}`,
      `HTTP runtime option definition: ${JSON.stringify(option.definition)}`,
      `HTTP option evidence mode: static; executors: ${executors}; recognized facts: ${facts.join(", ") || "none"}`,
    );
  }
  for (const effect of architecture.effects) {
    lines.push(`Effect: ${effect.id} (${effect.kind}; scope: ${effect.scope}; module: ${effect.module})`);
    for (const input of effect.inputs) {
      if (input.source === "decision") {
        if (!input.decision) throw new Error(`Missing metadata for decision ${input.id}`);
        lines.push(`  Decision dependency: ${input.id} (${input.influence}; ${input.purposes.join(", ")}); values: ${input.decision.options.map((option) => option.value).join(", ")}; effective value requires repository context.`);
        lines.push(...candidateRequirements(input.decision));
      } else {
        lines.push(`  Context dependency: ${input.source}.${"field" in input ? input.field : input.id} (${input.influence}; ${input.purposes.join(", ")})`);
        for (const contract of input.contracts ?? []) {
          lines.push(`    Candidate state contract: ${contract.module} (${contract.scope}); the adapter must identify the actual target and owner.`);
          for (const decision of Object.values(contract.decisions)) {
            lines.push(`    Candidate decision: ${decision.id}; values: ${decision.options.map(({ value }) => value).join(", ")}; effective value requires repository context.`);
            lines.push(...candidateRequirements(decision));
          }
        }
      }
    }
  }
  return lines.join("\n");
}

function parseDiscoveryOptions(args: string[]) {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 1) {
    const [flag, inline] = args[index].split(/=(.*)/s);
    if (!["--search", "--limit", "--offset"].includes(flag)) {
      throw new Error("Run matlas rules --help for discovery options. Use matlas inspect-rule <ID> for full rule metadata.");
    }
    if (values.has(flag)) throw new Error(`${flag} may only be specified once.`);
    const value = (inline ?? args[++index])?.trim();
    if (!value) throw new Error(`${flag} requires a value.`);
    values.set(flag, value);
  }

  function readInteger(flag: string, fallback: number, minimum: number, maximum: number) {
    const value = values.get(flag);
    if (value === undefined) return fallback;
    const number = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < minimum || number > maximum) {
      const range = flag === "--limit" ? `an integer from 1 to ${MAX_LIMIT}` : "a non-negative safe integer";
      throw new Error(`${flag} must be ${range}.`);
    }
    return number;
  }

  return {
    terms: values.get("--search")?.toLowerCase().split(/\s+/) ?? [],
    limit: readInteger("--limit", DEFAULT_LIMIT, 1, MAX_LIMIT),
    offset: readInteger("--offset", 0, 0, Number.MAX_SAFE_INTEGER),
  };
}

function getRuleDiscovery(registry: RuleRegistry, { terms, limit, offset }: ReturnType<typeof parseDiscoveryOptions>) {
  const entries = collectRuleDefinitions(registry);
  const exact = terms.length === 1 && entries.find(({ definition }) => definition.code.toLowerCase() === terms[0]);
  const matches = exact ? [exact] : entries.filter(({ category, definition }) => {
    if (terms.length === 0) return true;
    const { code, summary, kind, family, subject, tags } = definition;
    const group = getRuleCatalogGroup(category, definition);
    const keywords = [code, summary, category, group?.label, kind, family, subject, ...(tags ?? [])].join(" ").toLowerCase();
    return terms.every((term) => keywords.includes(term));
  });
  matches.sort((left, right) => left.definition.code.localeCompare(right.definition.code, "en"));
  // Keep the paginated v3 listing compact. An exact built-in ID adds its
  // qualification without projecting repository extensions onto the guide.
  const entry = exact ? getRuleGuide().find(({ code }) => code === exact.definition.code) : undefined;
  const catalog = entry && {
    profiles: [...new Set(entry.targets.flatMap(({ profiles }) => profiles))],
    targets: entry.targets,
    relatedRules: entry.relatedRules,
  };
  const rules = matches.slice(offset, offset + limit)
    .map(({ definition: { code, summary } }) => ({
      id: code,
      summary: summary.replace(/\s+/g, " ").trim(),
      ...(catalog && { catalog }),
    }));
  const next = offset + rules.length;
  return {
    apiVersion: "monoatlas.rule-discovery/v3",
    rules,
    pagination: { total: matches.length, offset, limit, nextOffset: next < matches.length ? next : null },
  };
}

function ruleDiscoveryText({ rules, pagination: { total, offset, nextOffset } }: ReturnType<typeof getRuleDiscovery>) {
  const heading = total === 0 ? "No rules match your search."
    : rules.length === 0 ? `No rules at offset ${offset}. ${total} rules match. Try --offset 0.`
    : `Showing rules ${offset + 1}–${offset + rules.length} of ${total}.`;
  const lines = [heading, ...rules.map(({ id, summary, catalog }) => {
    if (!catalog) return `${id} — ${summary}`;
    const labels = { client: "Client", server: "Server", package: "Packages", repository: "Repository" } as const;
    const profiles = catalog.profiles.length ? catalog.profiles.map((profile) => labels[profile]).join(", ") : "no qualified profile";
    const checks = catalog.targets.length
      ? catalog.targets.map(({ element, provider, integration, rule, recognition }) => `${element} [${provider}/${integration}:${rule}]: ${recognition}`).join("; ") : "";
    const related = catalog.relatedRules.length ? `\n  Related requirements: ${catalog.relatedRules.join(", ")}` : "";
    return `${id} — ${summary}\n  Profiles: ${profiles}${checks ? `\n  Recognition: ${checks}` : ""}${related}`;
  })];
  if (nextOffset !== null) lines.push(`For the next page, rerun with --offset ${nextOffset} and the same options. Filter with --search QUERY.`);
  lines.push("Inspect built-in rules with matlas inspect-rule <ID> and repository rules with matlas inspect-rule --workspace <ID>.");
  return lines.join("\n");
}

function providerRuleInspectionText(inspection: ReturnType<typeof inspectEslintRule>) {
  const { rule, provider, publicRuleIds, configuration } = inspection;
  return [
    `${rule.id} — ${rule.description ?? "No provider description is published."}`,
    `Provider: ${provider.id}@${provider.version}`,
    `Executor rule: ${rule.executorRuleId}`,
    `Documentation: ${rule.docsUrl ?? "not provided"}`,
    `Mapped MonoAtlas rules: ${publicRuleIds.length ? publicRuleIds.join(", ") : "none"}`,
    `MonoAtlas controls: ${configuration.controlsSupported ? "supported" : "unsupported"}`,
  ].join("\n");
}

async function loadWorkspaceRuleRegistry(repositoryRoot: string): Promise<RuleRegistry> {
  const extensionEntry = path.join(repositoryRoot, ".monoatlas/index.js");
  if (!fs.existsSync(extensionEntry)) return lintMessageRegistry;
  const { extension } = await loadWorkspaceCustomization(repositoryRoot);
  return mergeRuleRegistries(lintMessageRegistry, extension.registry);
}

export async function runRulesCommand({
  command,
  repositoryRoot,
  forwarded,
  format: requestedFormat,
  write,
}: Omit<CommandOptions, "root"> & { command: string; repositoryRoot: string }): Promise<CommandResult | null> {
  if (command === "rules") {
    const options = parseDiscoveryOptions(forwarded);
    const registry = await loadWorkspaceRuleRegistry(repositoryRoot);
    const discovery = getRuleDiscovery(registry, options);
    if (requestedFormat === "json") writeJson(write, discovery);
    else write(ruleDiscoveryText(discovery));
    return { ok: true, command, diagnostics: [], errors: [], discovery };
  }

  if (command === "inspect-rule") {
    const [first, second] = forwarded;
    const [flag, inline] = first?.split(/=(.*)/s) ?? [];
    const mode = ["--provider-rule", "--workspace"].includes(flag) ? flag : undefined;
    const ruleId = mode ? inline ?? second : first;
    const argumentCount = mode && inline === undefined ? 2 : 1;
    if (!ruleId || forwarded.length !== argumentCount) {
      throw new Error("Use matlas inspect-rule <ID>, --workspace <ID>, or --provider-rule <ID>. Run matlas inspect-rule --help for options.");
    }
    if (mode === "--provider-rule") {
      const inspection = inspectEslintRule(ruleId);
      const format = requestedFormat ?? "json";
      if (format === "text") write(providerRuleInspectionText(inspection));
      else writeJson(write, inspection, 2);
      return { ok: true, command, diagnostics: [], errors: [], inspection };
    }
    // Loading the workspace registry executes the repository's extension module.
    const workspace = mode === "--workspace";
    const registry = workspace ? await loadWorkspaceRuleRegistry(repositoryRoot) : lintMessageRegistry;
    let base;
    try {
      base = inspectRule(registry, ruleId);
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith("Unknown MonoAtlas rule ID ")) throw error;
      const hint = workspace ? "" : " Use matlas inspect-rule --workspace <ID> for repository rules.";
      throw new Error(`Unknown MonoAtlas rule ID ${JSON.stringify(ruleId)}. Run matlas rules --search <QUERY> to find matching IDs.${hint}`, { cause: error });
    }
    const { category, name, id } = base.rule;
    const registryByCategory: RuleRegistry = lintMessageRegistry;
    const builtIn = registryByCategory[category]?.[name]?.code === id;
    const architecture = builtIn ? getRuleArchitectureMetadata(id) : undefined;
    const inspection = builtIn
      ? { ...base, apiVersion: "monoatlas.rule-inspection/v4", architecture }
      : base;
    const format = requestedFormat ?? "json";
    if (format === "text") write(ruleInspectionText(base, architecture));
    else writeJson(write, inspection, 2);
    return { ok: true, command, diagnostics: [], errors: [], inspection };
  }

  return null;
}
