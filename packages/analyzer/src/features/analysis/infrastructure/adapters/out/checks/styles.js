import fs from "node:fs";

import { createStylePolicyModel, evaluateStyleFile, evaluateStyleImports, STYLE_RULE_IDS, STYLE_BOUNDARY_RULE_IDS } from "#src/features/architecture/domain/style-policy.js";
import { isIgnoredPath } from "#src/features/configuration/domain/ignored-path.js";
import { createDiagnostic } from "#src/features/diagnostics/domain/diagnostic.js";
import { isRuleEnabled } from "#src/features/repository/infrastructure/adapters/out/rule-controls.js";
import { parseStyleFacts, parseStyleScriptImports, parseStyleHtmlImports } from "#src/features/repository/infrastructure/adapters/out/style-facts.js";
import { observeStyleInventory, resolveStyleImport, isStylesheet } from "#src/features/repository/infrastructure/adapters/out/style-inventory.js";
import { architectureMessages } from "#src/features/rules/domain/registry/architecture/index.js";
import { getRuleControl } from "#src/features/rules/domain/rule-controls.js";

const ruleIds = [...STYLE_RULE_IDS, ...STYLE_BOUNDARY_RULE_IDS];
const definitions = new Map(Object.values(architectureMessages).map((definition) => [definition.code, definition]));

/** Native style adapter: syntax/resolution facts are evaluated by the domain style contract. */
export function checkStyles(config = {}, { onEvidence } = {}) {
  if (!config.architecture) return [];
  const controls = Object.fromEntries(ruleIds.map((id) => [id, getRuleControl(config.rules, id)]));
  if (ruleIds.every((id) => !controls[id].enabled)) return [];
  const inventory = observeStyleInventory(config);
  const stylesheetFacts = new Map();
  const edges = [];
  const unknown = [...inventory.unknown];
  for (const [file, absolute] of inventory.files) {
    const contents = fs.readFileSync(absolute, "utf8");
    if (isStylesheet(file) && !file.endsWith(".css")) throw new Error(`Style analysis does not support "${file}". The declared styling contract supports CSS and CSS Modules.`);
    const facts = isStylesheet(file) ? parseStyleFacts(contents, file)
      : file.endsWith(".html") ? parseStyleHtmlImports(contents, file) : parseStyleScriptImports(contents, file);
    if (isStylesheet(file)) stylesheetFacts.set(file, facts);
    if (facts.unrecognized?.length) unknown.push(file);
    for (const imported of facts.imports) {
      const edge = resolveStyleImport(config, inventory, file, imported);
      if (!edge.resolved) unknown.push(file);
      edges.push(edge);
    }
  }
  const allPaths = [...new Set([...inventory.files.keys(), ...edges.map((edge) => edge.target).filter((target) => target && !target.startsWith("../"))])];
  const model = createStylePolicyModel(inventory.references, allPaths);
  const findings = [...stylesheetFacts].flatMap(([file, facts]) => evaluateStyleFile(model, file, facts));
  findings.push(...evaluateStyleImports(model, edges, inventory.bootstraps));
  const enabled = (id, file) => !isIgnoredPath(file, config.ignores ?? []) && isRuleEnabled(config.rules, id, file, { root: inventory.root });
  const observed = Object.fromEntries(ruleIds.map((id) => [id, new Set()]));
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
  const unique = new Set();
  return findings.filter((entry) => {
    const key = `${entry.ruleId}:${entry.file}:${entry.line ?? 1}:${entry.detail}`;
    if (!enabled(entry.ruleId, entry.file) || unique.has(key)) return false;
    unique.add(key);
    return true;
  }).map(({ ruleId, file, detail, line, column, ...evidence }) => createDiagnostic({
    ruleId, capability: definitions.get(ruleId).capability ?? `repository.${ruleId}`, provider: { id: "monoatlas", rule: "style-policy", version: "1" },
    severity: controls[ruleId].severity ?? "error", certainty: "deterministic",
    location: { file, ...(line ? { line, column: column ?? 1 } : {}) }, message: detail,
    evidence, fix: { available: false, automatic: false },
  }));
}
