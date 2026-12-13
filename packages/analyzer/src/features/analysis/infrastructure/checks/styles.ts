import fs from "node:fs";

import { createStylePolicyModel, evaluateStyleFile, evaluateStyleImports, STYLE_RULE_IDS, STYLE_BOUNDARY_RULE_IDS } from "#src/features/architecture/index.js";
import type { ArchitectureInput, PortableScope, ReferenceArchitecturePaths } from "#src/features/architecture/index.js";
import { isIgnoredPath } from "#src/features/configuration/index.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import {
  isStylesheet, observeStyleInventory, parseStyleFacts, parseStyleHtmlImports, parseStyleScriptImports,
  resolveStyleImport,
} from "#src/features/repository/styles.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { architectureMessages } from "#src/features/rules/index.js";

interface StyleConfig {
  alias?: string;
  root?: string;
  architecture?: ArchitectureInput | null;
  portableScopes?: readonly PortableScope[];
  paths?: ReferenceArchitecturePaths;
  ignores?: string[];
  rules?: object;
}

const ruleIds = [...STYLE_RULE_IDS, ...STYLE_BOUNDARY_RULE_IDS];
const definitions = new Map(Object.values(architectureMessages).map((definition) => [definition.code, definition]));

/** Native style adapter: syntax/resolution facts are evaluated by the domain style contract. */
export function checkStyles(config: StyleConfig = {}, { onEvidence }: { onEvidence?: (evidence: { ruleId: string; paths: string[]; coverage: string }) => void } = {}): ReturnType<typeof createDiagnostic>[] {
  const portableScopes = (config.portableScopes ?? []).filter((scope) => scope.portable?.extensions.ui && scope.reference);
  if (!config.architecture && portableScopes.length === 0) return [];
  const controls = Object.fromEntries(ruleIds.map((id) => [id, getRuleControl(config.rules, id)]));
  if (ruleIds.every((id) => !controls[id].enabled)) return [];
  const inventory = observeStyleInventory({ ...config, architecture: config.architecture ?? undefined, portableScopes });
  const stylesheetFacts = new Map<string, ReturnType<typeof parseStyleFacts>>();
  const edges = [];
  const unknown = [...inventory.unknown];
  for (const [file, absolute] of inventory.files) {
    const contents = fs.readFileSync(absolute, "utf8");
    if (isStylesheet(file) && !file.endsWith(".css")) throw new Error(`Style analysis does not support "${file}". The declared styling contract supports CSS and CSS Modules.`);
    const facts = isStylesheet(file) ? parseStyleFacts(contents, file)
      : file.endsWith(".html") ? parseStyleHtmlImports(contents, file) : parseStyleScriptImports(contents, file);
    if ("selectors" in facts) stylesheetFacts.set(file, facts);
    if ("unrecognized" in facts && facts.unrecognized?.length) unknown.push(file);
    for (const imported of facts.imports) {
      const edge = resolveStyleImport(config, inventory, file, imported);
      if (!edge.resolved) unknown.push(file);
      edges.push(edge);
    }
  }
  const allPaths = [...new Set([...inventory.files.keys(), ...edges.map((edge) => edge.target).filter((target): target is string => !!target && !target.startsWith("../"))])];
  const publicStyles = [...new Set(portableScopes.flatMap((scope) => scope.publicStyles ?? []))];
  const model = createStylePolicyModel(inventory.references, allPaths, publicStyles);
  const findings = [...stylesheetFacts].flatMap(([file, facts]) => evaluateStyleFile(model, file, facts));
  findings.push(...evaluateStyleImports(model, edges, inventory.bootstraps));
  const enabled = (id: string, file: string) => !isIgnoredPath(file, config.ignores ?? []) && isRuleEnabled(config.rules, id, file, { root: inventory.root });
  const observed = Object.fromEntries(ruleIds.map((id) => [id, new Set<string>()]));
  for (const file of stylesheetFacts.keys()) {
    observed["STYLE-001"].add(file);
    if (model.classify(file).component) observed["STYLE-002"].add(file);
    if (model.classify(file).component && file.endsWith(".module.css")) observed["STYLE-003"].add(file);
  }
  for (const file of inventory.files.keys()) {
    observed["STYLE-004"].add(file);
    for (const id of STYLE_BOUNDARY_RULE_IDS) observed[id].add(file);
    if (model.globalEntry) observed["STYLE-006"].add(file);
  }
  if (model.globalEntry) for (const file of inventory.bootstraps) observed["STYLE-005"].add(file);
  for (const id of ruleIds) {
    const paths = [...observed[id]].filter((file) => enabled(id, file)).sort();
    onEvidence?.({ ruleId: id, paths, coverage: paths.length && !unknown.length ? "observed" : "unknown" });
  }
  const unique = new Set<string>();
  return findings.filter((entry) => {
    const key = `${entry.ruleId}:${entry.file}:${entry.line ?? 1}:${entry.detail}`;
    if (!enabled(entry.ruleId, entry.file) || unique.has(key)) return false;
    unique.add(key);
    return true;
  }).map(({ ruleId, file, detail, line, column, ...evidence }) => createDiagnostic({
    ruleId, capability: definitions.get(ruleId)?.capability ?? `repository.${ruleId}`, provider: { id: "monoatlas", rule: "style-policy", version: "1" },
    severity: controls[ruleId].severity ?? "error", certainty: "deterministic",
    location: { file, ...(line ? { line, column: column ?? 1 } : {}) }, message: detail,
    evidence, fix: { available: false, automatic: false },
  }));
}
