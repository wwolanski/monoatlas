import { FileIcon } from "@radix-ui/react-icons";
import { Select } from "@radix-ui/themes";
import { Package } from "lucide-react";
import { type ReactElement } from "react";

import { catalog, ROLES, semanticIcons } from "@web/features/structure/ui/structure-model.js";

import type { ArchitectureChoiceOption, ArchitectureDecisionOption, SemanticIdentity } from "@repoatlas/analyzer/architecture";

export function FolderIcon({ role, file = false }: { role: string; file?: boolean }): ReactElement {
  const color = ROLES[role]?.color ?? "gray";
  return <span className={`folder-icon folder-${color}`} aria-hidden="true">{file ? <FileIcon /> : <svg viewBox="0 0 20 20" fill="none"><path d="M2.4 5a1.6 1.6 0 0 1 1.6-1.6h4l1.7 2h6.3A1.6 1.6 0 0 1 17.6 7v8A1.6 1.6 0 0 1 16 16.6H4A1.6 1.6 0 0 1 2.4 15V5Z" fill="currentColor" opacity=".13" /><path d="M2.4 5a1.6 1.6 0 0 1 1.6-1.6h4l1.7 2h6.3A1.6 1.6 0 0 1 17.6 7v8A1.6 1.6 0 0 1 16 16.6H4A1.6 1.6 0 0 1 2.4 15V5Z" stroke="currentColor" strokeWidth="1.3" /></svg>}</span>;
}

export function SemanticMark({ identity, className = "" }: { identity: SemanticIdentity; className?: string }): ReactElement {
  const Icon = semanticIcons[identity.icon] ?? Package;
  return <span className={`semantic-mark ${className}`} data-color={identity.color} aria-hidden="true"><Icon data-color={identity.color} data-icon={identity.icon} /></span>;
}

export function ModuleLabel({ id }: { id: string }): ReactElement {
  const module = catalog.modules[id];
  return <span className="module-identity-label">{module && <SemanticMark identity={module.identity} className="flow-identity" />}<span>{module?.label ?? id}</span></span>;
}

export function DecisionSelect({ label, value, options, onValueChange, availability = [] }: {
  label: string;
  value: string;
  options: Record<string, ArchitectureDecisionOption>;
  onValueChange: (value: string) => void;
  availability?: readonly ArchitectureChoiceOption<string>[];
}): ReactElement {
  const selectedOption = options[value];
  const availabilityByValue = new Map(availability.map((option) => [option.value, option]));
  return <div className="field"><span className="field-label sr-only">{label}</span><Select.Root value={value} onValueChange={onValueChange}>
    <Select.Trigger aria-label={label} className="field-select" variant="surface">
      {selectedOption && <><SemanticMark identity={selectedOption.identity} className="select-identity" /><span>{selectedOption.label}</span></>}
    </Select.Trigger>
    <Select.Content position="popper">{Object.entries(options).map(([optionId, option]) => <Select.Item key={optionId} value={optionId} textValue={option.label} disabled={availabilityByValue.get(optionId)?.available === false}>
      <span className="select-option"><SemanticMark identity={option.identity} className="select-identity" /><span>{option.label}</span></span>
    </Select.Item>)}</Select.Content>
  </Select.Root></div>;
}
