import { createVitestPolicy, managedVitestSuiteIds, proposeTestingSystemV2, resolveVitestPolicy, testingSystemCatalog, validateTestingSystemConfig, type RepositoryModelConfig, type TestingDeviation, type TestingOwnerReference, type TestingQuarantine, type TestingRequirement, type TestingSystemGate } from "@monoatlas/analyzer/architecture";
import { AlertDialog, Button, Dialog } from "@radix-ui/themes";
import { ArrowLeft, ClipboardCheck, FileClock, ListChecks, PauseCircle, Pencil, Plus, Trash2, X } from "lucide-react";
import { useMemo, useState, type FormEvent, type ReactElement, type ReactNode } from "react";

import type { RepositoryEditorActions } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";
import { TestingListField } from "@web/features/seed-design/ui/components/repository/testing-list-field.js";
import styles from "@web/features/seed-design/ui/components/repository/testing-policies.module.css";

type EditRepository = RepositoryEditorActions["edit"];
type PolicyKey = "gates" | "requirements" | "quarantine" | "deviations";
type Policy = TestingSystemGate | TestingRequirement | TestingQuarantine | TestingDeviation;
const areas: { key: PolicyKey; title: string; description: string }[] = [
  { key: "gates", title: "Test gates", description: "Required suites and evidence for a release or workflow." },
  { key: "requirements", title: "Behavior requirements", description: "Expected behavior, criticality and review ownership." },
  { key: "quarantine", title: "Quarantined cases", description: "Known unstable cases with an owner and expiry date." },
  { key: "deviations", title: "Tracked deviations", description: "Temporary exceptions to a specific analyzer rule." },
];
const icons = { gates: ListChecks, requirements: ClipboardCheck, quarantine: PauseCircle, deviations: FileClock };
const explanations = {
  gates: "A gate defines the checks needed to proceed. Select the workspaces and suites, then choose which results count.",
  requirements: "Describe a user-visible outcome and who owns it. A critical behavior needs at least one test variant.",
  quarantine: "Track an unstable test until a deadline. Gates decide separately whether a quarantined result is acceptable.",
  deviations: "Record a temporary exception for one rule at one path. Include a contact, a follow-up issue and a deadline.",
};
const evidence: Record<string, string> = {
  inventory: "List test files", imports: "Trace dependencies", quality: "Check test code",
  discovery: "Identify test cases", results: "Collect outcomes", coverage: "Measure exercised code",
};
const hints: Record<string, string> = {
  id: "Use a stable name to identify this policy in reports.", maintainer: "Person or team responsible for follow-up.",
  issue: "A ticket number or link, such as QA-42.", path: "File or folder from the repository root.",
};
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
    <Label wide={options.wide} hint={hints[field]}>
      <span>{label}</span>
      <input required={options.required} aria-label={label} value={text(field)} placeholder={options.placeholder}
        onChange={(event) => update({ [field]: event.target.value })} />
    </Label>
  );
  const textarea = (field: string, label: string): ReactElement => (
    <Label wide><span>{label}</span><textarea placeholder={field === "description" ? "A customer receives a receipt after checkout." : "Describe the problem and how you plan to resolve it."} required aria-label={label} value={text(field)}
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
  const expiry = "expiresAt" in value && <Label hint="Use UTC. New entries start with a 30-day deadline.">
    <span>Expires at (UTC)</span>
    <input required type="datetime-local" step="1" value={value.expiresAt.replace(/Z$/, "")} onChange={(event) => {
      const time = event.currentTarget.value;
      update({ expiresAt: time ? time + (time.length === 16 ? ":00Z" : "Z") : "" });
    }} />
  </Label>;
  const choiceOwners = system.owners.map(({ owner }) => owner);
  let form: ReactElement;
  if (area === "gates") {
    const gate = value as TestingSystemGate;
    form = <><div className={styles.policyFormGrid}>{textInput("id", "Gate ID", { required: true })}<CheckList label="Owners in scope" options={[...new Set([...choiceOwners, ...gate.scopeOwners])]} value={gate.scopeOwners} onChange={(scopeOwners) => update({ scopeOwners })} />
      </div>
      <fieldset className={`${styles.policyField} ${styles.policyFieldset}`}>
        <legend>Required suites and variants</legend>
        <p className={styles.policyFootnote}>Choose which suites must run. A variant is a named way to run a suite, such as a browser or platform.</p>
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
        <p className={styles.policyFootnote}>Leave these unchecked for a strict gate. A flaky test only passed after retrying.</p>
        <div className={styles.policyToggleList}>
          {toggle("Allow skipped tests", gate.policy.allowSkip, (allowSkip) => update({ policy: { ...gate.policy, allowSkip } }))}
          {toggle("Allow flaky tests", gate.policy.allowFlaky, (allowFlaky) => update({ policy: { ...gate.policy, allowFlaky } }))}
          {toggle("Allow quarantined tests", gate.policy.allowQuarantine, (allowQuarantine) => update({ policy: { ...gate.policy, allowQuarantine } }))}
        </div>
      </fieldset>
      <details className={styles.evidence} open={gate.requiredCapabilities.length > 0 || undefined}>
        <summary>Required evidence · {gate.requiredCapabilities.length}</summary>
        <CheckList label="Required capabilities" options={caps} description={(option) => evidence[option]}
          value={gate.requiredCapabilities} onChange={(requiredCapabilities) => update({ requiredCapabilities })} />
      </details></>;
  } else if (area === "requirements") {
    const requirement = value as TestingRequirement;
    const requirementOwners = [...new Set([...choiceOwners, requirement.owner])];
    const suggestedVariants = [...new Set(system.suites.flatMap(({ variants }) => variants.map(({ id }) => id)))];
    form = <div className={styles.policyFormGrid}>
      {textInput("id", "Requirement ID", { required: true })}
      {choose("Owner", requirementOwners, requirement.owner, (owner) => update({ owner: owner as TestingOwnerReference }))}
      {textarea("description", "Behavior requirement")}
      <div className={styles.policyField} data-wide="true"><TestingListField label="Required variants" value={requirement.variants} onChange={(variants) => update({ variants })} placeholder="default" />
        {suggestedVariants.length > 0 && <small>Available suite variants · {suggestedVariants.join(", ")}. You can also enter any variant name used by your project.</small>}
      </div>
      <div className={styles.policyToggleList}>
        {toggle("Critical behavior", requirement.critical, (critical) => update({ critical }))}
        {toggle("Requires review", requirement.review.required, (required) => update({ review: { ...requirement.review, required } }))}
      </div>
      {requirement.review.required && <>
        <Label><span>Reviewer</span><input aria-label="Reviewer" value={requirement.review.reviewer ?? ""}
          onChange={(event) => update({ review: { ...requirement.review, reviewer: event.target.value || null } })} /></Label>
        <Label hint="Use a UTC timestamp like 2026-03-01T10:00:00Z"><span>Reviewed at (UTC)</span><input aria-label="Reviewed at (UTC)" value={requirement.review.reviewedAt ?? ""}
          onChange={(event) => update({ review: { ...requirement.review, reviewedAt: event.target.value || null } })} /></Label>
        <Label hint="Which behavior or part of the project was reviewed?"><span>Review scope</span><input aria-label="Review scope" value={requirement.review.scope ?? ""}
          onChange={(event) => update({ review: { ...requirement.review, scope: event.target.value || null } })} /></Label>
      </>}
    </div>;
  } else if (area === "quarantine") {
    const item = value as TestingQuarantine;
    form = <div className={styles.policyFormGrid}>
      {choose("Suite", [...new Set([...system.suites.map(({ id }) => id), item.suite])], item.suite, (suite) => update({ suite, variant: suiteVariants(suite)[0] ?? "" }))}
      {choose("Variant", [...new Set([...suiteVariants(item.suite), item.variant])], item.variant, (variant) => update({ variant }))}
      <Label hint="Leave empty to cover the whole variant."><span>Case ID (optional)</span><input aria-label="Case ID (optional)" value={item.caseId ?? ""}
        onChange={(event) => update({ caseId: event.target.value || null })} /></Label>
      {textInput("maintainer", "Maintainer", { required: true })}
      {textInput("issue", "Tracking issue", { required: true })}
      {expiry}
      {textarea("reason", "Quarantine reason")}
    </div>;
  } else {
    const item = value as TestingDeviation;
    form = <div className={styles.policyFormGrid}>
      <Label hint="Choose an ID or enter a custom rule like TEAM-001.">Analyzer rule ID<input aria-label="Analyzer rule ID" list="testing-analyzer-rule-ids" required value={item.ruleId} onChange={(event) => update({ ruleId: event.target.value })} /></Label>
      <datalist id="testing-analyzer-rule-ids">{ruleIds.map((ruleId) => <option value={ruleId} key={ruleId} />)}</datalist>
      {textInput("path", "Affected path", { required: true })}
      {textInput("maintainer", "Maintainer", { required: true })}
      {textInput("issue", "Tracking issue", { required: true })}
      {expiry}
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

function VitestProfileChoice({ config, onEdit }: { config: RepositoryModelConfig; onEdit: EditRepository }): ReactElement | null {
  const system = config.testingSystem;
  const [choice, setChoice] = useState<"profile" | "none" | null>(null);
  const [preview, setPreview] = useState<"profile" | "none" | null>(null);
  const [issue, setIssue] = useState<string | null>(null);
  const [workerLimit, setWorkerLimit] = useState(String(resolveVitestPolicy(system)?.nestedAnalysis.matlasCheckMaxWorkers ?? 1));
  if (!system) return null;

  const currentPolicy = resolveVitestPolicy(system);
  const existingChoice = system.apiVersion === "monoatlas.testing-system/v2" ? currentPolicy ? "profile" : "none" : null;
  const desiredChoice = choice ?? existingChoice;
  const parsedWorkerLimit = Number(workerLimit);
  const validWorkerLimit = /^\d+$/.test(workerLimit) && Number.isSafeInteger(parsedWorkerLimit) && parsedWorkerLimit > 0;
  const workerLimitError = validWorkerLimit ? null : "Enter a positive whole number of workers.";
  const suiteIds = managedVitestSuiteIds(system);
  const nextPolicy = preview === "profile" && validWorkerLimit ? createVitestPolicy(parsedWorkerLimit) : null;
  const proposed = preview && (preview === "none" || validWorkerLimit) ? proposeTestingSystemV2(system, nextPolicy) : null;
  const profileChanged = desiredChoice !== null && (desiredChoice !== existingChoice ||
    desiredChoice === "profile" && parsedWorkerLimit !== (currentPolicy?.nestedAnalysis.matlasCheckMaxWorkers ?? 1));

  const apply = (): void => {
    if (!preview || preview === "profile" && !validWorkerLimit) return;
    const problem = onEdit((current) => {
      const currentSystem = current.testingSystem;
      if (!currentSystem) return current;
      return { ...current, testingSystem: proposeTestingSystemV2(currentSystem, preview === "profile" ? createVitestPolicy(parsedWorkerLimit) : null) };
    });
    setIssue(problem);
    if (!problem) {
      setChoice(null);
      setPreview(null);
      setWorkerLimit(String(preview === "profile" ? parsedWorkerLimit : 1));
    }
  };

  return <section className={styles.profile} aria-labelledby="vitest-profile-title">
    <header><div><h4 id="vitest-profile-title">Vitest execution profile</h4><p>Choose whether managed Vitest suites use the shared execution requirements.</p></div>
      <span className={styles.profileVersion}>{system.apiVersion.endsWith("/v2") ? "v2" : "v1"}</span></header>
    <div className={styles.profileChoices} role="group" aria-label="Vitest profile choice">
      <label><input type="radio" name="vitest-profile" value="profile" checked={desiredChoice === "profile"}
        onChange={() => { setChoice("profile"); setIssue(null); }} />Apply the Vitest profile</label>
      <label><input type="radio" name="vitest-profile" value="none" checked={desiredChoice === "none"}
        onChange={() => { setChoice("none"); setIssue(null); }} />Keep v2 with no Vitest profile</label>
    </div>
    {desiredChoice === "profile" && <label className={styles.policyField}>
      <span>Nested matlas check worker limit</span>
      <input aria-label="Nested matlas check worker limit" type="number" min="1" step="1" value={workerLimit}
        aria-invalid={Boolean(workerLimitError)} onChange={(event) => { setWorkerLimit(event.currentTarget.value); setIssue(null); }} />
      <small>This limit applies to nested analysis launched by tests. It does not change the outer Vitest worker limit.</small>
      {workerLimitError && <small role="alert">{workerLimitError}</small>}
    </label>}
    {system.apiVersion === "monoatlas.testing-system/v1" && <p className={styles.policyFootnote}>The current v1 declaration is unchanged until you preview and apply one of these explicit v2 choices.</p>}
    {system.apiVersion === "monoatlas.testing-system/v2" && <p className={styles.policyFootnote}>
      {currentPolicy ? `Active for ${suiteIds.length} managed Vitest ${suiteIds.length === 1 ? "suite" : "suites"}.` : "The v2 declaration explicitly has no Vitest profile."}
    </p>}
    {currentPolicy && suiteIds.length > 0 && <ul className={styles.profileSuiteList} aria-label="Managed Vitest suites">{suiteIds.map((id) => <li key={id}><code>{id}</code></li>)}</ul>}
    {profileChanged && desiredChoice && <button className={styles.policySecondary} type="button" disabled={desiredChoice === "profile" && !validWorkerLimit}
      onClick={() => setPreview(desiredChoice)}>Preview change</button>}
    {issue && <p className={styles.policyError} role="alert">{issue}</p>}
    <Dialog.Root open={preview !== null} onOpenChange={(open) => { if (!open) setPreview(null); }}>
      <Dialog.Content maxWidth="500px" className={styles.policyDialog}>
        {preview && proposed && <>
          <header className={styles.policyDialogHeader}><div><Dialog.Title>Review Vitest profile change</Dialog.Title>
            <Dialog.Description>The proposal preserves existing owners, suites, gates, requirements, quarantines and deviations.</Dialog.Description></div>
            <button type="button" className={styles.policyIconButton} aria-label="Close profile preview" onClick={() => setPreview(null)}><X size={16} /></button>
          </header>
          <div className={styles.profilePreview}>
            <p><strong>Schema:</strong> {system.apiVersion} → {proposed.apiVersion}</p>
            <p><strong>Profile choice:</strong> {preview === "profile" ? "Apply to all managed Vitest suites" : "Explicitly no Vitest profile"}</p>
            {preview === "profile" && <ul><li>Pool: forks; isolation and file parallelism enabled.</li><li>Global <code>sequence.concurrent</code> is disabled; per-file concurrency remains a separate rule.</li><li>Nested <code>matlas check</code> limit: {parsedWorkerLimit} workers.</li></ul>}
            <p><strong>Managed Vitest suites:</strong> {suiteIds.length ? suiteIds.join(", ") : "none currently declared"}</p>
            <p>{preview === "profile" ? "The profile applies to all currently declared and future managed Vitest suites." : "The v2 declaration will explicitly leave managed Vitest suites without this profile."}</p>
            <p>Playwright and other runners are unaffected.</p>
          </div>
          <footer className={styles.policyDialogFooter}><button className={styles.policySecondary} type="button" onClick={() => setPreview(null)}>Cancel</button>
            <button className={styles.policyPrimary} type="button" onClick={apply}>Apply v2 choice</button></footer>
        </>}
      </Dialog.Content>
    </Dialog.Root>
  </section>;
}

export function TestingPolicies({ config, onEdit }: { config: RepositoryModelConfig; onEdit: EditRepository }): ReactElement {
  const [active, setActive] = useState<PolicyKey | null>(null);
  const [removing, setRemoving] = useState<Policy | null>(null);
  const [dialog, setDialog] = useState<{ area: PolicyKey; value: Policy } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const system = config.testingSystem;
  const counts = useMemo(() => Object.fromEntries(keys.map((key) => [key, system?.[key].length ?? 0])) as Record<PolicyKey, number>, [system]);
  if (!system) return <section className={styles.policy}><div className={styles.policyEmpty}><h4>No test system configured</h4><p>Configure test scopes and suites before adding policies.</p></div></section>;
  const area = areas.find((entry) => entry.key === active);
  const list = active ? system[active] as readonly Policy[] : [];
  const remove = (key: PolicyKey, item: Policy): void => {
    const issue = onEdit((current) => {
      const currentSystem = current.testingSystem;
      return currentSystem ? { ...current, testingSystem: { ...currentSystem, [key]: currentSystem[key].filter((entry) => entry !== item) as never } } : current;
    });
    setActionError(issue);
  };
  const save = (value: Policy): string | null => {
    const key = dialog!.area;
    const initial = dialog!.value;
    const existing = system[key] as readonly Policy[];
    const nextList = existing.includes(initial) ? existing.map((item) => item === initial ? value : item) : [...existing, value];
    const issue = onEdit((current) => {
      const currentSystem = current.testingSystem;
      return currentSystem ? { ...current, testingSystem: { ...currentSystem, [key]: nextList as never } } : current;
    });
    setActionError(issue);
    if (issue) return issue;
    setDialog(null);
    return null;
  };
  const canAdd = !["gates", "quarantine"].includes(active ?? "") || system.suites.length > 0;
  return <div className={styles.policy} onKeyDown={(event) => {
    if (event.key === "Escape" && active && !event.defaultPrevented && event.currentTarget.contains(event.target as Node)) {
      event.stopPropagation();
      setActive(null);
    }
  }}>
    {active === null ? <><VitestProfileChoice config={config} onEdit={onEdit} /><nav className={styles.policyOverview} aria-label="Testing policy groups">{areas.map((entry) => { const Icon = icons[entry.key]; return <button key={entry.key} className={styles.policyTile} type="button" onClick={() => { setActive(entry.key); setActionError(null); }}>
      <span className={styles.policyTileTitle}><Icon size={17} />{entry.title}</span><span className={styles.policyCount}>{counts[entry.key]}</span><p>{entry.description}</p>
    </button>; })}</nav></> : <>
      <header className={styles.policyHeader}><button type="button" className={styles.policyBack} onClick={() => { setActive(null); setActionError(null); }}><ArrowLeft size={14} />Policies</button><div><h3>{area?.title}</h3><p>{area?.description}</p></div><button type="button" className={styles.policyAdd} disabled={!canAdd} onClick={() => setDialog({ area: active, value: createDraft(active, config) })}><Plus size={15} />Add</button></header>
      {actionError && <p className={styles.policyError} role="alert">{actionError}</p>}
      {list.length ? <div className={styles.policyList}>{list.map((item, index) => <article className={styles.policyRow} key={`${rowTitle(active, item)}-${index}`}>
        <div className={styles.policyRowMain}><strong className={styles.policyRowTitle} title={rowTitle(active, item)}>{rowTitle(active, item)}</strong><span className={styles.policyRowSummary} title={rowSummary(active, item)}>{rowSummary(active, item)}</span>{rowDescription(active, item) && <span className={styles.policyRowDescription} title={rowDescription(active, item)}>{rowDescription(active, item)}</span>}</div>
        <div className={styles.policyRowActions}><button type="button" className={styles.policyIconButton} aria-label={`Edit ${rowTitle(active, item)}`} onClick={() => setDialog({ area: active, value: item })}><Pencil size={15} /></button><button type="button" className={styles.policyIconButton} data-danger="true" aria-label={`Remove ${rowTitle(active, item)}`} onClick={() => setRemoving(item)}><Trash2 size={15} /></button></div>
      </article>)}</div> : <div className={styles.policyEmpty}><h4>No {area?.title.toLowerCase()} yet</h4><p>{["gates", "quarantine"].includes(active) && system.suites.length === 0 ? `Create at least one test suite before defining ${active === "gates" ? "a gate" : "a quarantine entry"}.` : `Add a ${area?.title.toLowerCase().replace(/s$/, "")} to make the policy explicit.`}</p></div>}
    </>}
    <AlertDialog.Root open={Boolean(removing)} onOpenChange={(open) => { if (!open) setRemoving(null); }}>
      <AlertDialog.Content maxWidth="430px">
        <AlertDialog.Title>Remove this policy?</AlertDialog.Title>
        <AlertDialog.Description size="2">Remove {active && removing && <strong>{rowTitle(active, removing)}</strong>} from the project. Its test suites will remain in place.</AlertDialog.Description>
        <div className={styles.confirm}>
          <AlertDialog.Cancel><Button color="gray" variant="soft">Cancel</Button></AlertDialog.Cancel>
          <AlertDialog.Action><Button color="red" onClick={() => { if (active && removing) remove(active, removing); }}>Remove policy</Button></AlertDialog.Action>
        </div>
      </AlertDialog.Content>
    </AlertDialog.Root>
    <Dialog.Root open={Boolean(dialog)} onOpenChange={(open) => { if (!open) setDialog(null); }}><Dialog.Content maxWidth="660px" className={styles.policyDialog}>
      {dialog && <><header className={styles.policyDialogHeader}><div><Dialog.Title>{(system[dialog.area] as readonly Policy[]).includes(dialog.value) ? "Edit" : "Add"} {areas.find(({ key }) => key === dialog.area)?.title.toLowerCase().replace(/s$/, "")}</Dialog.Title><Dialog.Description>{explanations[dialog.area]}</Dialog.Description></div><button type="button" className={styles.policyIconButton} aria-label="Close policy editor" onClick={() => setDialog(null)}><X size={16} /></button></header><PolicyForm key={`${dialog.area}-${rowTitle(dialog.area, dialog.value)}`} area={dialog.area} config={config} initial={dialog.value} onSave={save} onCancel={() => setDialog(null)} /></>}
    </Dialog.Content></Dialog.Root>
  </div>;
}
