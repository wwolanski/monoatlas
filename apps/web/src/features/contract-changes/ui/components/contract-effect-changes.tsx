import { ChevronDownIcon, ChevronRightIcon } from "@radix-ui/react-icons";
import { CornerDownRight } from "lucide-react";
import { Fragment, useId, useState, type ReactElement } from "react";

import { SemanticMark } from "@web/shared/ui/architecture/architecture-visuals.js";

import { ContractChangeDetails } from "@web/features/contract-changes/ui/components/contract-change-details.js";
import { CHANGE_LABELS, changeSummary, contractIdentity } from "@web/features/contract-changes/ui/model/contract-change-presentation.js";
import type { ContractHistoryEntry } from "@web/features/contract-changes/ui/model/contract-history.types.js";

export function ContractEffectChanges({ entry }: { entry: ContractHistoryEntry }): ReactElement {
  const [expanded, setExpanded] = useState<string | null>(null);
  const id = useId();
  return <table className="contract-history-table contract-effect-table"><caption className="sr-only">Affected contracts for edit {entry.revision}</caption><thead><tr><th scope="col"><span className="sr-only">From parent edit</span></th><th scope="col">Contract</th><th scope="col">Owner</th><th scope="col">Change</th><th scope="col">Summary</th><th scope="col"><span className="sr-only">Inspect</span></th></tr></thead><tbody>
      {entry.changes.map((change, index) => {
        const effect = change.after ?? change.before;
        if (!effect) return null;
        const open = expanded === change.instanceId;
        const detailsId = `${id}-${index}`;
        return <Fragment key={change.instanceId}><tr className="contract-history-row" data-effect-change={change.status} data-expanded={open}>
          <td className="contract-effect-parent"><CornerDownRight size={16} strokeWidth={1.5} aria-hidden="true" /></td>
          <th scope="row"><span className="contract-history-identity"><SemanticMark identity={contractIdentity(effect)} /><span title={effect.label}>{effect.label}</span></span></th>
          <td><span className="contract-history-owner" title={change.owner}>{change.owner}</span></td><td><span className="contract-change-status" data-status={change.status}>{CHANGE_LABELS[change.status]}</span></td><td className="contract-history-summary" title={changeSummary(change)}>{changeSummary(change)}</td>
          <td><button type="button" className="contract-inspect-button" aria-label={`Inspect ${effect.label} change ${entry.revision}`} aria-expanded={open} aria-controls={detailsId} onClick={() => setExpanded(open ? null : change.instanceId)}>{open ? <ChevronDownIcon /> : <ChevronRightIcon />}</button></td>
        </tr><tr className="contract-history-detail-row" id={detailsId} hidden={!open}><td colSpan={6}>{open && <ContractChangeDetails entry={{ ...entry, change }} />}</td></tr></Fragment>;
      })}
    </tbody></table>;
}
