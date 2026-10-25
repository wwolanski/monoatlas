import { assertRuleContext } from "#src/domain/rules/registry/rule-contract.js";

/** Arrays here represent sets of scopes, conditions and origins, never patches. */
function canonical(value) {
  if (Array.isArray(value)) return [...new Map(value.map((entry) => { const normalized = canonical(entry); return [JSON.stringify(normalized), normalized]; })).values()].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}
const key = (value) => JSON.stringify(canonical(value));
const unique = (values) => canonical(values);
const active = (application) => application?.applicability === "applicable";

function ruleApplicationId({ ruleId, scope, owner, target }) {
  if (typeof ruleId !== "string" || !ruleId || !["repository", "feature"].includes(scope) || typeof owner !== "string" || !owner || typeof target?.id !== "string" || !target.id || typeof target.owner !== "string" || !target.owner) throw new TypeError("Rule application requires a rule, scope, source owner and logical target owner/id");
  if (scope === "repository" && owner !== "repository" || scope === "feature" && owner === "repository") throw new TypeError("Application owner does not match its scope");
  return JSON.stringify([ruleId, scope, owner, target.owner, target.id]);
}

/** Sources are evaluated after effective decisions: overridden values are not sources. */
export function composeRuleApplications({ definitions, sources, rules = {} }) {
  const byRule = new Map(definitions.map((definition) => [definition.code, definition]));
  if (byRule.size !== definitions.length) throw new TypeError("Duplicate rule IDs in application definitions");
  const groups = new Map();
  for (const source of sources) {
    const definition = byRule.get(source.ruleId);
    if (!definition) throw new TypeError(`Unknown activation rule ${source.ruleId}`);
    const id = ruleApplicationId(source);
    if (!["applicable", "out-of-scope", "unknown"].includes(source.applicability)) throw new TypeError(`Invalid application status for ${id}`);
    if (active(source)) assertRuleContext(definition.parametersSchema, source.parameters ?? {}, `${definition.code}.parameters`);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(source);
  }
  const applications = [...groups].map(([id, entries]) => {
    const enabled = entries.filter(active);
    const unknown = entries.filter((entry) => entry.applicability === "unknown");
    const selected = enabled.length ? enabled : unknown.length ? unknown : entries;
    const source = selected[0];
    const definition = byRule.get(source.ruleId);
    const signature = (entry) => key({ parameters: entry.parameters ?? {}, conditions: entry.conditions ?? [], target: entry.target });
    if (enabled.some((entry) => signature(entry) !== signature(source))) throw new TypeError(`Conflicting parameters, conditions or target for application ${id}; reconcile the active policy sources.`);
    const configured = rules[definition.code];
    const control = { enabled: true, severity: null, exceptions: [], options: {}, ...(typeof configured === "boolean" ? { enabled: configured } : configured) };
    return {
      id, ruleId: definition.code, kind: definition.kind, family: definition.family, subject: definition.subject,
      summary: definition.summary, scope: source.scope, owner: source.owner,
      target: canonical(source.target), parameters: canonical(source.parameters ?? {}), conditions: unique(source.conditions ?? []),
      origins: unique([...selected, ...unknown].flatMap((entry) => entry.origins ?? [])),
      applicability: enabled.length ? "applicable" : unknown.length ? "unknown" : "out-of-scope",
      unresolvedInputs: unique([...selected, ...unknown].flatMap((entry) => entry.unresolvedInputs ?? []).concat(unknown.map((entry) => ({ source: "activation", status: "unknown", origins: entry.origins ?? [] })))),
      combination: "all-constraints",
      controls: { ...control, severity: control.severity ?? definition.defaultSeverity },
      execution: { status: "not-run" },
    };
  }).sort((a, b) => a.id.localeCompare(b.id));
  return { apiVersion: "repoatlas.rule-applications/v1", applications };
}

export function compareRuleApplications(before, after) {
  if ([before, after].some((value) => value?.apiVersion !== "repoatlas.rule-applications/v1")) throw new TypeError("Expected repoatlas.rule-applications/v1");
  const left = new Map(before.applications.map((application) => [application.id, application]));
  const right = new Map(after.applications.map((application) => [application.id, application]));
  const result = { enable: [], disable: [], change: [], originsOnly: [], unresolved: [], unchanged: [] };
  for (const id of [...new Set([...left.keys(), ...right.keys()])].sort()) {
    const previous = left.get(id), next = right.get(id);
    const pair = { id, ruleId: (next ?? previous).ruleId, before: previous ?? null, after: next ?? null };
    const observed = (entry) => entry ? { target: entry.target, parameters: entry.parameters, conditions: entry.conditions, applicability: entry.applicability,
      unresolvedInputs: entry.unresolvedInputs.map((input) => input.source === "activation" ? { source: input.source, status: input.status } : input) } : null;
    if (key(observed(previous)) !== key(observed(next)) && [previous, next].some((entry) => entry?.applicability === "unknown" || entry?.unresolvedInputs.length)) result.unresolved.push(pair);
    if (previous?.applicability === "unknown" || next?.applicability === "unknown") {
      if (previous && next && key(observed(previous)) === key(observed(next))) {
        if (key(previous.origins) !== key(next.origins)) result.originsOnly.push(pair);
        else result.unchanged.push(pair);
      }
      continue;
    }
    if (!active(previous) && active(next)) result.enable.push(next);
    else if (active(previous) && !active(next)) result.disable.push(previous);
    else if (active(previous) && active(next)) {
      const semantics = (entry) => key({ target: entry.target, parameters: entry.parameters, conditions: entry.conditions });
      if (semantics(previous) !== semantics(next)) result.change.push(pair);
      else if (key(previous.origins) !== key(next.origins)) result.originsOnly.push(pair);
      else result.unchanged.push(pair);
    }
  }
  return result;
}
