import fs from "node:fs";
import path from "node:path";

import {
  collectRuleDefinitions,
  formatRuleInspection,
  inspectRule,
  lintMessageRegistry,
  mergeRuleRegistries,
} from "@repoatlas/analyzer/registry";
import { loadWorkspaceCustomization } from "@repoatlas/analyzer/workspace";
import { getRuleArchitectureMetadata } from "@repoatlas/analyzer/architecture";
import { inspectEslintRule } from "@repoatlas/analyzer/eslint";

function candidateRequirements(decision) {
  return decision.options.flatMap((option) => {
    const requires = [];
    if (option.requires) requires.push(`extensions ${[option.requires].flat().join(", ")}`);
    if (option.requiresNodes?.length) requires.push(`nodes ${option.requiresNodes.join(", ")}`);
    if (option.requiresLayers?.length) requires.push(`layers ${option.requiresLayers.join(", ")}`);
    for (const [id, values] of Object.entries(option.requiresDecisions ?? {})) requires.push(`${id}=${values.join("|")}`);
    return requires.length ? [`    If candidate ${decision.id}=${option.value} is selected: require ${requires.join(", ")}.`] : [];
  });
}

function staticRuleInspectionText(inspection) {
  const lines = [formatRuleInspection(inspection),
    `Reason: ${inspection.rule.reason}`,
    `Fix: ${inspection.rule.fix}`,
    `Resolved parameter schema: ${JSON.stringify(inspection.rule.parametersSchema)}`,
    "Application conditions (static dependencies; effective activation requires path inspection):",
    `Architecture support: ${inspection.architecture.status} — ${inspection.architecture.reason}`,
    `Projection: ${inspection.architecture.projection.support} — ${inspection.architecture.projection.reason}`];
  for (const effect of inspection.architecture.effects) {
    lines.push(`Effect: ${effect.id} (${effect.kind}; scope: ${effect.scope}; module: ${effect.module})`);
    for (const input of effect.inputs) {
      if (input.source === "decision") {
        lines.push(`  Decision dependency: ${input.id} (${input.influence}; ${input.purposes.join(", ")}); values: ${input.decision.options.map((option) => option.value).join(", ")}; effective value requires repository context.`);
        lines.push(...candidateRequirements(input.decision));
      } else {
        lines.push(`  Context dependency: ${input.source}.${input.field} (${input.influence}; ${input.purposes.join(", ")})`);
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

function getRuleDiscovery(registry) {
  return {
    apiVersion: "repoatlas.rule-discovery/v2",
    rules: collectRuleDefinitions(registry)
      .map(({ definition }) => inspectRule(registry, definition.code).rule)
      .sort((left, right) => left.id.localeCompare(right.id)),
  };
}

function providerRuleInspectionText(inspection) {
  const { rule, provider, publicRuleIds, configuration } = inspection;
  return [
    `${rule.id} — ${rule.description ?? "No provider description is published."}`,
    `Provider: ${provider.id}@${provider.version}`,
    `Executor rule: ${rule.executorRuleId}`,
    `Documentation: ${rule.docsUrl ?? "not provided"}`,
    `Mapped RepoAtlas rules: ${publicRuleIds.length ? publicRuleIds.join(", ") : "none"}`,
    `RepoAtlas controls: ${configuration.controlsSupported ? "supported" : "unsupported"}`,
  ].join("\n");
}

async function loadDiscoveryRegistry(repositoryRoot) {
  const extensionEntry = path.join(repositoryRoot, ".repoatlas/index.js");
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
}) {
  if (command === "rules") {
    if (forwarded.length > 0) {
      throw new Error(
        "Usage: repoatlas rules. Use repoatlas inspect-rule <ID> for full rule metadata.",
      );
    }
    const registry = await loadDiscoveryRegistry(repositoryRoot);
    const discovery = getRuleDiscovery(registry);
    write(requestedFormat === "text"
      ? discovery.rules.map((rule) => `${rule.id} — ${rule.summary}\n  Kind: ${rule.kind}; family: ${rule.family}; subject: ${rule.subject}\n  Reason: ${rule.reason}\n  Fix: ${rule.fix}`).join("\n")
      : JSON.stringify(discovery, null, 2));
    return { ok: true, command, diagnostics: [], errors: [] };
  }

  if (command === "inspect-rule") {
    const providerRule = forwarded[0] === "--provider-rule" || forwarded[0]?.startsWith("--provider-rule=");
    const providerRuleId = forwarded[0]?.startsWith("--provider-rule=")
      ? forwarded[0].slice("--provider-rule=".length)
      : forwarded[1];
    const providerArgumentCount = forwarded[0]?.startsWith("--provider-rule=") ? 1 : 2;
    if (providerRule ? forwarded.length !== providerArgumentCount || !providerRuleId : forwarded.length !== 1) {
      throw new Error("Usage: repoatlas inspect-rule <ID> [--format json|text]");
    }
    if (providerRule) {
      const inspection = inspectEslintRule(providerRuleId);
      const format = requestedFormat ?? "json";
      write(format === "text"
        ? providerRuleInspectionText(inspection)
        : JSON.stringify(inspection, null, 2));
      return { ok: true, command, diagnostics: [], errors: [], inspection };
    }
    // Static inspection must be safe even when repository extension code throws
    // or mutates the workspace. Executable extension discovery belongs to rules.
    const base = inspectRule(lintMessageRegistry, forwarded[0]);
    const inspection = { ...base, apiVersion: "repoatlas.rule-inspection/v4",
      architecture: getRuleArchitectureMetadata(base.rule.id) };
    const format = requestedFormat ?? "json";
    write(
      format === "text"
        ? staticRuleInspectionText(inspection)
        : JSON.stringify(inspection, null, 2),
    );
    return { ok: true, command, diagnostics: [], errors: [], inspection };
  }

  return null;
}
