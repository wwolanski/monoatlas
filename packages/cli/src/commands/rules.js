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

function getRuleDiscovery(registry) {
  return {
    apiVersion: "repoatlas.rule-discovery/v1",
    rules: collectRuleDefinitions(registry)
      .map(({ definition }) => ({
        id: definition.code,
        summary: definition.summary,
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
  };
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
    write(JSON.stringify(discovery, null, 2));
    return { ok: true, command, diagnostics: [], errors: [] };
  }

  if (command === "inspect-rule") {
    if (forwarded.length !== 1) {
      throw new Error("Usage: repoatlas inspect-rule <ID> [--format json|text]");
    }
    const registry = await loadDiscoveryRegistry(repositoryRoot);
    const inspection = inspectRule(registry, forwarded[0]);
    const format = requestedFormat ?? "json";
    write(
      format === "text"
        ? formatRuleInspection(inspection)
        : JSON.stringify(inspection, null, 2),
    );
    return { ok: true, command, diagnostics: [], errors: [], inspection };
  }

  return null;
}
