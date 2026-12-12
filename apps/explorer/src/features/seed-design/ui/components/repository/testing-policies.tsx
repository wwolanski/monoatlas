import { testingSystemCatalog, validateTestingSystemConfig, type RepositoryModelConfig, type TestingDeviation, type TestingOwnerReference, type TestingQuarantine, type TestingRequirement, type TestingSystemGate } from "@monoatlas/analyzer/architecture";
import { Cross2Icon, Pencil1Icon, PlusIcon, TrashIcon } from "@radix-ui/react-icons";
import { Dialog } from "@radix-ui/themes";
import { useMemo, useState, type FormEvent, type ReactElement, type ReactNode } from "react";

import type { RepositoryEditorActions } from "@explorer/features/seed-design/application/state/store/seed-design-store.types.js";
import { TestingListField } from "@explorer/features/seed-design/ui/components/repository/testing-list-field.js";
import styles from "@explorer/features/seed-design/ui/components/repository/testing-policies.module.css";

type EditRepository = RepositoryEditorActions["edit"];
type PolicyKey = "gates" | "requirements" | "quarantine" | "deviations";
type Policy = TestingSystemGate | TestingRequirement | TestingQuarantine | TestingDeviation;
const areas: { key: PolicyKey; title: string; description: string }[] = [
  { key: "gates", title: "Test gates", description: "Required suites and evidence for a release or workflow." },
  { key: "requirements", title: "Behavior requirements", description: "Expected behavior, criticality and review ownership." },
  { key: "quarantine", title: "Quarantined cases", description: "Known unstable cases with an owner and expiry date." },
  { key: "deviations", title: "Tracked deviations", description: "Time limited exceptions to a specific analyzer rule." },
];
const keys = ["gates", "requirements", "quarantine", "deviations"] as const;
const caps = testingSystemCatalog.capabilities;
const ruleIds: string[] = [];
for (const value of Object.values(testingSystemCatalog.ruleIds)) {
  if (typeof value === "string") ruleIds.push(value);
  else if (Array.isArray(value)) {
    for (const ruleId of value) if (typeof ruleId === "string") ruleIds.push(ruleId);
  }
}

function uniqueId(list: readonly { id?: string; ruleId?: string }[], base: string): string {
  let next = base;
  let index = 1;
  while (list.some((item) => item.id === next || item.ruleId === next)) next = `${base}-${index++}`;
  return next;
}
function defaultExpiry(): string { return new Date(Date.now() + 30 * 86400000).toISOString().replace(/\.\d{3}Z$/, "Z"); }
function createDraft(key: PolicyKey, config: RepositoryModelConfig): Policy {
  const system = config.testingSystem!;
  const suite = system.suites[0];
  const variants = suite?.variants.map(({ id }) => id) ?? [];
  if (key === "gates") return { id: uniqueId(system.gates, "test-gate"), scopeOwners: system.owners.map(({ owner }) => owner),
    requiredSuites: suite ? [{ suite: suite.id, variants }] : [], requiredCapabilities: [], policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } };
  if (key === "requirements") return { id: uniqueId(system.requirements, "BEHAVIOR-001"), owner: system.owners[0]?.owner ?? "repository",
    description: "", critical: false, variants, review: { required: false, reviewer: null, reviewedAt: null, scope: null } };
  if (key === "quarantine") return { suite: suite?.id ?? "", caseId: null, variant: variants[0] ?? "", reason: "", maintainer: "", issue: "", expiresAt: defaultExpiry() };
  return { ruleId: "TEST-001", path: "", reason: "", maintainer: "", issue: "", expiresAt: defaultExpiry() };
}

function Label({ children, wide = false, hint }: { children: ReactNode; wide?: boolean; hint?: string }): ReactElement {
  return <label className={styles.policyField} data-wide={wide || undefined}>{children}{hint && <small>{hint}</small>}</label>;
}
function CheckList<T extends string>({ label, options, value, onChange, description }: {
  label: string;
  options: readonly T[];
  value: readonly T[];
  onChange: (value: T[]) => void;
  description?: (value: T) => string;
}): ReactElement {
  return <fieldset className={`${styles.policyField} ${styles.policyFieldset}`}>
    <legend>{label}</legend>
    <div className={styles.policyChoiceList}>
      {options.map((option) => <label key={option} className={styles.policyChoice}>
        <input type="checkbox" checked={value.includes(option)} onChange={(event) => {
          onChange(event.target.checked ? [...value, option] : value.filter((item) => item !== option));
        }} />
        <span>{option}{description?.(option) && <small>{description(option)}</small>}</span>
      </label>)}
    </div>
  </fieldset>;
}

function PolicyForm({ area, config, initial, onSave, onCancel }: {
  area: PolicyKey;
  config: RepositoryModelConfig;
  initial: Policy;
  onSave: (value: Policy) => string | null;
  onCancel: () => void;
}): ReactElement {
  const [value, setValue] = useState<Policy>(initial);
  const [error, setError] = useState<string | null>(null);
  const system = config.testingSystem!;
  const update = (patch: Partial<Policy>): void => {
    setError(null);
    setValue((previous) => ({ ...previous, ...patch }));
  };
  const save = (event: FormEvent): void => {
    event.preventDefault();
    const existing = system[area] as readonly Policy[];
    const wasEditing = existing.includes(initial);
    const list = wasEditing ? existing.map((item) => item === initial ? value : item) : [...existing, value];
    const candidate = { ...system, [area]: list };
    const issue = validateTestingSystemConfig(candidate, config)[0];
    if (issue) {
      setError(`${issue.field}: ${issue.message}`);
      return;
    }
    const saveError = onSave(value);
    if (saveError) setError(saveError);
  };
  const suiteVariants = (suiteId: string): string[] =>
    system.suites.find(({ id }) => id === suiteId)?.variants.map(({ id }) => id) ?? [];
  const text = (field: string): string => {
    if (field === "id" && "id" in value) return value.id;
    if (field === "description" && "description" in value) return value.description;
    if (field === "reason" && "reason" in value) return value.reason;
    if (field === "path" && "path" in value) return value.path;
    if (field === "maintainer" && "maintainer" in value) return value.maintainer;
    if (field === "issue" && "issue" in value) return value.issue;
    if (field === "expiresAt" && "expiresAt" in value) return value.expiresAt;
    return "";
  };
  const textInput = (field: string, label: string, options: { required?: boolean; placeholder?: string; wide?: boolean } = {}): ReactElement => (
    <Label wide={options.wide}>
      <span>{label}</span>
      <input required={options.required} aria-label={label} value={text(field)} placeholder={options.placeholder}
        onChange={(event) => update({ [field]: event.target.value })} />
    </Label>
  );
  const textarea = (field: string, label: string): ReactElement => (
    <Label wide><span>{label}</span><textarea required aria-label={label} value={text(field)}
      onChange={(event) => update({ [field]: event.target.value })} /></Label>
  );
  const choose = (label: string, options: readonly string[], selected: string, onChange: (value: string) => void): ReactElement => (
    <Label><span>{label}</span><select aria-label={label} value={selected} onChange={(event) => onChange(event.target.value)}>
      {options.map((option) => <option value={option} key={option}>{option}</option>)}
    </select></Label>
  );
  const toggle = (label: string, checked: boolean, onChange: (checked: boolean) => void): ReactElement => (
    <label className={styles.policyToggle}>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />{label}
    </label>
  );
  const choiceOwners = system.owners.map(({ owner }) => owner);
  let form: ReactElement;
  if (area === "gates") {
    const gate = value as TestingSystemGate;
    form = <><div className={styles.policyFormGrid}>{textInput("id", "Gate ID", { required: true })}<CheckList label="Owners in scope" options={[...new Set([...choiceOwners, ...gate.scopeOwners])]} value={gate.scopeOwners} onChange={(scopeOwners) => update({ scopeOwners })} />
      <CheckList label="Required capabilities" options={caps} value={gate.requiredCapabilities} onChange={(requiredCapabilities) => update({ requiredCapabilities })} /></div>
      <fieldset className={`${styles.policyField} ${styles.policyFieldset}`}>
        <legend>Required suites and variants</legend>
        {system.suites.length ? <div className={styles.policyChoiceList}>
          {system.suites.map((suite) => {
            const selected = gate.requiredSuites.find(({ suite: id }) => id === suite.id);
            return <div key={suite.id} className={styles.policySuiteChoice}>
              <label className={styles.policyChoice}>
                <input type="checkbox" checked={Boolean(selected)} onChange={(event) => update({
                  requiredSuites: event.target.checked
                    ? [...gate.requiredSuites, { suite: suite.id, variants: suiteVariants(suite.id) }]
                    : gate.requiredSuites.filter(({ suite: id }) => id !== suite.id),
                })} />
                <span><b>{suite.id}</b><small>{suite.owner} · {suite.kind} · {suite.runner}</small></span>
              </label>
              {selected && <div className={styles.policyVariantChoices}>
                {suiteVariants(suite.id).map((variant) => <label key={variant}>
                  <input type="checkbox" checked={selected.variants.includes(variant)} onChange={(event) => update({
                    requiredSuites: gate.requiredSuites.map((item) => item.suite === suite.id ? {
                      ...item,
                      variants: event.target.checked
                        ? [...item.variants, variant]
                        : item.variants.filter((entry) => entry !== variant),
                    } : item),
                  })} />{variant}
                </label>)}
              </div>}
            </div>;
          })}
        </div> : <p className={styles.policyFootnote}>Add a test suite before requiring one in a gate.</p>}
      </fieldset>
      <fieldset className={`${styles.policyField} ${styles.policyFieldset}`}>
        <legend>Policy allowances</legend>
        <div className={styles.policyToggleList}>
          {toggle("Allow skipped tests", gate.policy.allowSkip, (allowSkip) => update({ policy: { ...gate.policy, allowSkip } }))}
          {toggle("Allow flaky tests", gate.policy.allowFlaky, (allowFlaky) => update({ policy: { ...gate.policy, allowFlaky } }))}
          {toggle("Allow quarantined tests", gate.policy.allowQuarantine, (allowQuarantine) => update({ policy: { ...gate.policy, allowQuarantine } }))}
        </div>
      </fieldset></>;
  } else if (area === "requirements") {
    const requirement = value as TestingRequirement;
    const requirementOwners = [...new Set([...choiceOwners, requirement.owner])];
    const suggestedVariants = [...new Set(system.suites.flatMap(({ variants }) => variants.map(({ id }) => id)))];
    form = <div className={styles.policyFormGrid}>
      {textInput("id", "Requirement ID", { required: true })}
      {choose("Owner", requirementOwners, requirement.owner, (owner) => update({ owner: owner as TestingOwnerReference }))}
      {textarea("description", "Behavior requirement")}
      <div className={styles.policyField} data-wide="true"><TestingListField label="Required variants" value={requirement.variants} onChange={(variants) => update({ variants })} placeholder="default" />
        {suggestedVariants.length > 0 && <small>Existing suite variants: {suggestedVariants.join(", ")}. You can also enter any variant name used by your project.</small>}
      </div>
      <div className={styles.policyToggleList}>
        {toggle("Critical behavior", requirement.critical, (critical) => update({ critical }))}
        {toggle("Requires review", requirement.review.required, (required) => update({ review: { ...requirement.review, required } }))}
      </div>
      {requirement.review.required && <>
        <Label><span>Reviewer</span><input aria-label="Reviewer" value={requirement.review.reviewer ?? ""}
          onChange={(event) => update({ review: { ...requirement.review, reviewer: event.target.value || null } })} /></Label>
        <Label><span>Reviewed at (UTC)</span><input aria-label="Reviewed at (UTC)" value={requirement.review.reviewedAt ?? ""}
          onChange={(event) => update({ review: { ...requirement.review, reviewedAt: event.target.value || null } })} /></Label>
        <Label><span>Review scope</span><input aria-label="Review scope" value={requirement.review.scope ?? ""}
          onChange={(event) => update({ review: { ...requirement.review, scope: event.target.value || null } })} /></Label>
      </>}
    </div>;
  } else if (area === "quarantine") {
    const item = value as TestingQuarantine;
    form = <div className={styles.policyFormGrid}>
      {choose("Suite", [...new Set([...system.suites.map(({ id }) => id), item.suite])], item.suite, (suite) => update({ suite, variant: suiteVariants(suite)[0] ?? "" }))}
      {choose("Variant", [...new Set([...suiteVariants(item.suite), item.variant])], item.variant, (variant) => update({ variant }))}
      <Label><span>Case ID (optional)</span><input aria-label="Case ID (optional)" value={item.caseId ?? ""}
        onChange={(event) => update({ caseId: event.target.value || null })} /></Label>
      {textInput("maintainer", "Maintainer")}
      {textInput("issue", "Tracking issue")}
      {textInput("expiresAt", "Expires at (ISO date-time)", { required: true })}
      {textarea("reason", "Quarantine reason")}
    </div>;
  } else {
    const item = value as TestingDeviation;
    form = <div className={styles.policyFormGrid}>
      <Label>Analyzer rule ID<input aria-label="Analyzer rule ID" list="testing-analyzer-rule-ids" required value={item.ruleId} onChange={(event) => update({ ruleId: event.target.value })} /></Label>
      <datalist id="testing-analyzer-rule-ids">{ruleIds.map((ruleId) => <option value={ruleId} key={ruleId} />)}</datalist>
      {textInput("path", "Affected path", { required: true })}
      {textInput("maintainer", "Maintainer", { required: true })}
      {textInput("issue", "Tracking issue", { required: true })}
      {textInput("expiresAt", "Expires at (ISO date-time)", { required: true })}
      {textarea("reason", "Reason for deviation")}
    </div>;
  }
  return <form onSubmit={save}>
    <div className={styles.policyDialogBody}>{form}{error && <p role="alert" className={styles.policyError}>{error}</p>}</div>
    <footer className={styles.policyDialogFooter}><button className={styles.policySecondary} type="button" onClick={onCancel}>Cancel</button><button className={styles.policyPrimary} type="submit">Save policy</button></footer>
  </form>;
}

function rowTitle(area: PolicyKey, item: Policy): string {
  if (area === "gates" || area === "requirements") return (item as TestingSystemGate | TestingRequirement).id;
  return area === "quarantine" ? (item as TestingQuarantine).caseId || (item as TestingQuarantine).suite : (item as TestingDeviation).ruleId;
}
function rowSummary(area: PolicyKey, item: Policy): string {
  if (area === "gates") { const gate = item as TestingSystemGate; return `${gate.scopeOwners.length} owners · ${gate.requiredSuites.length} suites · ${gate.requiredCapabilities.length} capabilities`; }
  if (area === "requirements") { const requirement = item as TestingRequirement; return `${requirement.owner} · ${requirement.critical ? "critical" : "standard"}${requirement.variants.length ? ` · ${requirement.variants.join(", ")}` : ""}`; }
  if (area === "quarantine") { const quarantine = item as TestingQuarantine; return `${quarantine.suite} · ${quarantine.variant} · expires ${quarantine.expiresAt.slice(0, 10)}`; }
  const deviation = item as TestingDeviation; return `${deviation.path} · ${deviation.maintainer} · expires ${deviation.expiresAt.slice(0, 10)}`;
}
function rowDescription(area: PolicyKey, item: Policy): string {
  if (area === "requirements") return (item as TestingRequirement).description;
  if (area === "quarantine" || area === "deviations") return (item as TestingQuarantine | TestingDeviation).reason;
  return "";
}

export function TestingPolicies({ config, onEdit }: { config: RepositoryModelConfig; onEdit: EditRepository }): ReactElement {
  const [active, setActive] = useState<PolicyKey | null>(null);
  const [dialog, setDialog] = useState<{ area: PolicyKey; value: Policy } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const system = config.testingSystem;
  const counts = useMemo(() => Object.fromEntries(keys.map((key) => [key, system?.[key].length ?? 0])) as Record<PolicyKey, number>, [system]);
  if (!system) return <section className={styles.policy}><div className={styles.policyEmpty}><h4>No test system configured</h4><p>Configure test scopes and suites before adding policies.</p></div></section>;
  const area = areas.find((entry) => entry.key === active);
  const list = active ? system[active] as readonly Policy[] : [];
  const remove = (key: PolicyKey, item: Policy): void => {
    const issue = onEdit((current) => ({ ...current, testingSystem: { ...current.testingSystem!, [key]: current.testingSystem![key].filter((entry) => entry !== item) } }));
    setActionError(issue);
  };
  const save = (value: Policy): string | null => {
    const key = dialog!.area;
    const initial = dialog!.value;
    const existing = system[key] as readonly Policy[];
    const nextList = existing.includes(initial) ? existing.map((item) => item === initial ? value : item) : [...existing, value];
    const issue = onEdit((current) => ({ ...current, testingSystem: { ...current.testingSystem!, [key]: nextList as never } }));
    setActionError(issue);
    if (issue) return issue;
    setDialog(null);
    return null;
  };
  const canAdd = !["gates", "quarantine"].includes(active ?? "") || system.suites.length > 0;
  return <div className={styles.policy}>
    {active === null ? <nav className={styles.policyOverview} aria-label="Testing policy groups">{areas.map((entry) => <button key={entry.key} className={styles.policyTile} type="button" onClick={() => { setActive(entry.key); setActionError(null); }}>
      <span className={styles.policyTileTitle}>{entry.title}</span><span className={styles.policyCount}>{counts[entry.key]}</span><p>{entry.description}</p>
    </button>)}</nav> : <>
      <header className={styles.policyHeader}><button type="button" className={styles.policyBack} onClick={() => { setActive(null); setActionError(null); }}>← Policies</button><div><h3>{area?.title}</h3><p>{area?.description}</p></div><button type="button" className={styles.policyAdd} disabled={!canAdd} onClick={() => setDialog({ area: active, value: createDraft(active, config) })}><PlusIcon />Add</button></header>
      {actionError && <p className={styles.policyError} role="alert">{actionError}</p>}
      {list.length ? <div className={styles.policyList}>{list.map((item, index) => <article className={styles.policyRow} key={`${rowTitle(active, item)}-${index}`}>
        <div className={styles.policyRowMain}><strong className={styles.policyRowTitle} title={rowTitle(active, item)}>{rowTitle(active, item)}</strong><span className={styles.policyRowSummary} title={rowSummary(active, item)}>{rowSummary(active, item)}</span>{rowDescription(active, item) && <span className={styles.policyRowDescription} title={rowDescription(active, item)}>{rowDescription(active, item)}</span>}</div>
        <div className={styles.policyRowActions}><button type="button" className={styles.policyIconButton} aria-label={`Edit ${rowTitle(active, item)}`} onClick={() => setDialog({ area: active, value: item })}><Pencil1Icon /></button><button type="button" className={styles.policyIconButton} data-danger="true" aria-label={`Remove ${rowTitle(active, item)}`} onClick={() => remove(active, item)}><TrashIcon /></button></div>
      </article>)}</div> : <div className={styles.policyEmpty}><h4>No {area?.title.toLowerCase()} yet</h4><p>{["gates", "quarantine"].includes(active) && system.suites.length === 0 ? `Create at least one test suite before defining ${active === "gates" ? "a gate" : "a quarantine entry"}.` : `Add a ${area?.title.toLowerCase().replace(/s$/, "")} to make the policy explicit.`}</p></div>}
    </>}
    <Dialog.Root open={Boolean(dialog)} onOpenChange={(open) => { if (!open) setDialog(null); }}><Dialog.Content maxWidth="660px" className={styles.policyDialog}>
      {dialog && <><header className={styles.policyDialogHeader}><div><Dialog.Title>{(system[dialog.area] as readonly Policy[]).includes(dialog.value) ? "Edit" : "Add"} {areas.find(({ key }) => key === dialog.area)?.title.toLowerCase().replace(/s$/, "")}</Dialog.Title><Dialog.Description>Configure this policy using the declared owners, suites and analyzer options.</Dialog.Description></div><button type="button" className={styles.policyIconButton} aria-label="Close policy editor" onClick={() => setDialog(null)}><Cross2Icon /></button></header><PolicyForm key={`${dialog.area}-${rowTitle(dialog.area, dialog.value)}`} area={dialog.area} config={config} initial={dialog.value} onSave={save} onCancel={() => setDialog(null)} /></>}
    </Dialog.Content></Dialog.Root>
  </div>;
}
