import { editRepositoryArchitectureChoice } from "@monoatlas/analyzer/architecture";
import { Button, Flex, Text, TextField } from "@radix-ui/themes";
import { useState } from "react";

import type { ArchitectureChoiceEdit, ArchitectureChoiceTarget, AuthoredRepositoryConfigV4, RepositoryModelReference } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

interface EditorProps {
  config: AuthoredRepositoryConfigV4;
  reference: RepositoryModelReference;
  onApply: (edit: ArchitectureChoiceEdit) => string | null;
}

type Preview = ReturnType<typeof editRepositoryArchitectureChoice>;
type Scope = "owner" | "template" | "unit" | "profile-owner" | "profile-template";

export function ArchitectureChoiceEditor({ config, reference, onApply }: EditorProps): ReactElement {
  const owners = [
    ...reference.applications.map(({ id, profile, unitKind, units }) => ({
      id, kind: "application" as const, profile: profile.id, unitKind, units: units.map(({ id }) => id), hasTemplate: true,
    })),
    ...reference.packages.map(({ id, policy }) => ({
      id, kind: "package" as const, profile: "package" as const, unitKind: "feature" as const,
      units: Object.keys(policy.features ?? {}), hasTemplate: policy.layout === "feature-layered",
    })),
  ];
  const [ownerId, setOwnerId] = useState(owners[0] ? `${owners[0].kind}:${owners[0].id}` : "");
  const [scope, setScope] = useState<Scope>("owner");
  const [unit, setUnit] = useState("");
  const [choice, setChoice] = useState<ArchitectureChoiceEdit["choice"]>("decisions");
  const [id, setId] = useState("");
  const [value, setValue] = useState("");
  const [preview, setPreview] = useState<{ result: Preview; edit: ArchitectureChoiceEdit } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const owner = owners.find(({ kind, id }) => `${kind}:${id}` === ownerId);
  const template = owner?.hasTemplate === true;

  function clear() { setPreview(null); setError(null); }
  function review(action: ArchitectureChoiceEdit["action"]) {
    if (!owner) return;
    clear();
    try {
      const ownerTarget = { kind: owner.kind, id: owner.id };
      const target: ArchitectureChoiceTarget = scope === "profile-owner" || scope === "profile-template"
        ? { profile: owner.profile, scope: scope === "profile-template" ? "template" : "owner" }
        : scope === "unit" ? { owner: ownerTarget, scope: owner.unitKind, unit: unit || owner.units[0] }
          : { owner: ownerTarget, scope };
      const selection = { target, choice, id: id.trim() };
      const edit: ArchitectureChoiceEdit = action === "inherit" ? { ...selection, action }
        : { ...selection, action, value: JSON.parse(value) as unknown };
      setPreview({ result: editRepositoryArchitectureChoice(config, edit), edit });
    } catch (problem) { setError(problem instanceof Error ? problem.message : String(problem)); }
  }

  return <Flex direction="column" gap="3">
    <label>Owner <select value={ownerId} onChange={(event) => {
      setOwnerId(event.target.value); setScope("owner"); setUnit(""); clear();
    }}>
      {!owners.length && <option value="">No owners declared</option>}
      {owners.map(({ kind, id }) => <option value={`${kind}:${id}`} key={`${kind}:${id}`}>{id} · {kind}</option>)}
    </select></label>
    <label>Scope <select value={scope} onChange={(event) => { setScope(event.target.value as Scope); clear(); }}>
      <option value="owner">Owner</option>
      {template && <option value="template">Owner template</option>}
      {!!owner?.units.length && <option value="unit">{owner.unitKind === "module" ? "Module" : "Feature"}</option>}
      <option value="profile-owner">Shared profile settings</option>
      {template && <option value="profile-template">Shared profile template</option>}
    </select></label>
    {scope === "unit" && <label>Unit <select value={unit || owner?.units[0]} onChange={(event) => { setUnit(event.target.value); clear(); }}>
      {owner?.units.map((id) => <option key={id}>{id}</option>)}
    </select></label>}
    <label>Choice kind <select value={choice} onChange={(event) => { setChoice(event.target.value as ArchitectureChoiceEdit["choice"]); clear(); }}>
      <option value="decisions">Decision</option><option value="extensions">Extension</option>
    </select></label>
    <Text as="label">Choice ID <TextField.Root value={id} onChange={(event) => { setId(event.target.value); clear(); }} /></Text>
    <Text as="label">Value as JSON <TextField.Root value={value} onChange={(event) => { setValue(event.target.value); clear(); }} /></Text>
    <Flex gap="2" wrap="wrap">
      <Button variant="soft" disabled={!owner || !id || !value} onClick={() => review("set")}>Preview explicit value</Button>
      <Button variant="soft" disabled={!owner || !id} onClick={() => review("inherit")}>Preview inheritance</Button>
    </Flex>
    {error && <Text color="red" role="alert">{error}</Text>}
    {preview && <section aria-label="Architecture edit preview">
      <Text as="p"><code>{preview.result.editKeys.join(".")}</code></Text>
      {!!preview.result.changed.length && <ul aria-label="Affected recipients">{preview.result.changed.map(({ owner, scope, unit, before, after }) =>
        <li key={`${owner.kind}:${owner.id}:${scope}:${unit ?? ""}`}>{owner.id}{unit ? ` / ${unit}` : ` / ${scope}`} · {JSON.stringify(before?.value ?? null)} → {JSON.stringify(after?.value ?? null)}</li>)}</ul>}
      {!!preview.result.overridden.length && <ul aria-label="Local overrides">{preview.result.overridden.map(({ owner, scope, unit }) =>
        <li key={`${owner.kind}:${owner.id}:${scope}:${unit ?? ""}`}>{owner.id}{unit ? ` / ${unit}` : ` / ${scope}`} keeps its declared value</li>)}</ul>}
      <Button onClick={() => { const problem = onApply(preview.edit); if (problem) setError(problem); else clear(); }}>Apply to design</Button>
    </section>}
  </Flex>;
}
