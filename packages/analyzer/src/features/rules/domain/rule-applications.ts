import { assertRuleContext } from "#src/features/rules/domain/registry/rule-contract.js";
import type { ApplicationInputs, ApplicationSource, RuleApplication, RuleApplicationComparison, RuleApplicationModel } from "#src/features/rules/domain/rule-applications.types.js";
type ApplicationTarget = RuleApplication["target"];
type Controls = NonNullable<ApplicationInputs["rules"]>;

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOverride(value: unknown): value is Controls[string] {
  if (typeof value === "boolean") return true;
  if (!object(value)) return false;
  const { enabled, exceptions, severity, options } = value;
  return (enabled === undefined || typeof enabled === "boolean")
    && (severity == null || severity === "warn" || severity === "error" || severity === "warning" || severity === "info")
    && (exceptions === undefined || (Array.isArray(exceptions) && exceptions.every(item => typeof item === "string")))
    && (options === undefined || object(options));
}

/** Read the explicit overrides without materializing defaults or reordering exceptions. */
export function readApplicationControls(value: unknown = {}): Controls {
  if (!object(value)) throw new TypeError("Expected rule controls grouped by rule ID.");
  const overrides: [string, Controls[string]][] = [];
  for (const [id, control] of Object.entries(value)) {
    if (!isOverride(control)) throw new TypeError(`Invalid rule control for ${id}`);
    overrides.push([id, control]);
  }
  return Object.fromEntries(overrides);
}

function activationStatus(input: unknown) {
  if (input && typeof input === "object" && "source" in input && input.source === "activation") {
    return { source: input.source, status: "status" in input ? input.status : undefined };
  }
  return input;
}

/** Arrays here represent sets of scopes, conditions and origins, never patches. */
function canonical(value: ApplicationTarget): ApplicationTarget;
function canonical(value: readonly unknown[]): readonly unknown[];
function canonical(value: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>>;
function canonical(value: unknown): unknown;
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return [...new Map(value.map((entry) => { const normalized = canonical(entry); return [JSON.stringify(normalized), normalized]; })).values()].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => [key, canonical(item)]));
  return value;
}
const key = (value: unknown) => JSON.stringify(canonical(value));
const unique = (values: readonly unknown[]) => canonical(values);
const active = <T extends Pick<RuleApplication, "applicability">>(
  application: T | undefined,
): application is T & { applicability: "applicable" } => application?.applicability === "applicable";

function ruleApplicationId({ ruleId, scope, owner, target }: ApplicationSource) {
  if (typeof ruleId !== "string" || !ruleId || !["repository", "feature"].includes(scope) || typeof owner !== "string" || !owner || typeof target?.id !== "string" || !target.id || typeof target.owner !== "string" || !target.owner) throw new TypeError("Rule application requires a rule, scope, source owner and logical target owner/id");
  if (scope === "repository" && owner !== "repository" || scope === "feature" && owner === "repository") throw new TypeError("Application owner does not match its scope");
  return JSON.stringify([ruleId, scope, owner, target.owner, target.id]);
}

/** Sources are evaluated after effective decisions: overridden values are not sources. */
export function composeRuleApplications({ definitions, sources, rules = {} }: ApplicationInputs): RuleApplicationModel {
  const byRule = new Map(definitions.map((definition) => [definition.code, definition]));
  if (byRule.size !== definitions.length) throw new TypeError("Duplicate rule IDs in application definitions");
  const groups = new Map<string, ApplicationSource[]>();
  for (const source of sources) {
    const definition = byRule.get(source.ruleId);
    if (!definition) throw new TypeError(`Unknown activation rule ${source.ruleId}`);
    const id = ruleApplicationId(source);
    if (!["applicable", "out-of-scope", "unknown"].includes(source.applicability)) throw new TypeError(`Invalid application status for ${id}`);
    if (active(source)) {
      if (!definition.parametersSchema) throw new TypeError(`Missing parameter schema for ${definition.code}`);
      assertRuleContext(definition.parametersSchema, source.parameters ?? {}, `${definition.code}.parameters`);
    }
    const group = groups.get(id);
    if (group) group.push(source);
    else groups.set(id, [source]);
  }
  const applications = [...groups].map(([id, entries]): RuleApplication => {
    const enabled = entries.filter(active);
    const unknown = entries.filter((entry) => entry.applicability === "unknown");
    const selected = enabled.length ? enabled : unknown.length ? unknown : entries;
    const source = selected[0];
    const definition = byRule.get(source.ruleId);
    if (!definition) throw new TypeError(`Unknown activation rule ${source.ruleId}`);
    const signature = (entry: ApplicationSource) => key({ parameters: entry.parameters ?? {}, conditions: entry.conditions ?? [], target: entry.target });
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
      controls: { ...control, severity: control.severity === "warn" ? "warning" : control.severity ?? definition.defaultSeverity },
      execution: { status: "not-run" },
    };
  }).sort((a, b) => a.id.localeCompare(b.id));
  return { apiVersion: "monoatlas.rule-applications/v1", applications };
}

export function compareRuleApplications(before: RuleApplicationModel, after: RuleApplicationModel): RuleApplicationComparison {
  if ([before, after].some((value) => value?.apiVersion !== "monoatlas.rule-applications/v1")) throw new TypeError("Expected monoatlas.rule-applications/v1");
  const left = new Map(before.applications.map((application) => [application.id, application]));
  const right = new Map(after.applications.map((application) => [application.id, application]));
  const result: { [K in keyof RuleApplicationComparison]: RuleApplicationComparison[K][number][] } = { enable: [], disable: [], change: [], originsOnly: [], unresolved: [], unchanged: [] };
  for (const id of [...new Set([...left.keys(), ...right.keys()])].sort()) {
    const previous = left.get(id), next = right.get(id);
    const application = next ?? previous;
    if (!application) continue;
    const pair = { id, ruleId: application.ruleId, before: previous ?? null, after: next ?? null };
    const observed = (entry: RuleApplication | undefined) => entry ? { target: entry.target, parameters: entry.parameters, conditions: entry.conditions, applicability: entry.applicability,
      unresolvedInputs: entry.unresolvedInputs.map(activationStatus) } : null;
    if (previous?.applicability === "unknown" || next?.applicability === "unknown") {
      if (previous && next && key(observed(previous)) === key(observed(next))) {
        if (key(previous.origins) !== key(next.origins)) result.originsOnly.push(pair);
        else result.unchanged.push(pair);
      } else result.unresolved.push(pair);
      continue;
    }
    if (!active(previous) && active(next)) result.enable.push(next);
    else if (active(previous) && !active(next)) result.disable.push(previous);
    else if (active(previous) && active(next)) {
      const semantics = (entry: RuleApplication) => key({ target: entry.target, parameters: entry.parameters, conditions: entry.conditions });
      if (semantics(previous) !== semantics(next)) result.change.push(pair);
      else if (key(previous.origins) !== key(next.origins)) result.originsOnly.push(pair);
      else result.unchanged.push(pair);
    }
  }
  return result;
}
