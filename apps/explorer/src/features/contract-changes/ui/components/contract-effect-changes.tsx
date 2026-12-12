import { ChevronDownIcon, ChevronRightIcon } from "@radix-ui/react-icons";
import { CornerDownRight } from "lucide-react";
import { Fragment, useId, useState, type ReactElement } from "react";

import { SemanticMark } from "@explorer/shared/ui/components/architecture/architecture-visuals.js";

import { ContractChangeDetails } from "@explorer/features/contract-changes/ui/components/contract-change-details.js";
import styles from "@explorer/features/contract-changes/ui/components/contract-changes.module.css";
import { CHANGE_LABELS, changeSummary, contractIdentity } from "@explorer/features/contract-changes/ui/model/contract-change-presentation.js";
import type { ContractHistoryEntry } from "@explorer/features/contract-changes/ui/model/contract-history.types.js";

export function ContractEffectChanges({ entry }: { entry: ContractHistoryEntry }): ReactElement {
  const [expanded, setExpanded] = useState<string | null>(null);
  const id = useId();
  return <table className={[styles["contract-history-table"], styles["contract-effect-table"]].join(" ")}><caption className={styles.visuallyHidden}>Affected contracts for edit {entry.revision}</caption><thead><tr><th scope="col"><span className={styles.visuallyHidden}>From parent edit</span></th><th scope="col">Contract</th><th scope="col">Owner</th><th scope="col">Change</th><th scope="col">Summary</th><th scope="col"><span className={styles.visuallyHidden}>Inspect</span></th></tr></thead><tbody>
      {entry.changes.map((change, index) => {
        const effect = change.after ?? change.before;
        if (!effect) return null;
        const open = expanded === change.instanceId;
        const detailsId = `${id}-${index}`;
        return <Fragment key={change.instanceId}><tr className={styles["contract-history-row"]} data-effect-change={change.status} data-expanded={open}>
          <td className={styles["contract-effect-parent"]}><CornerDownRight size={16} strokeWidth={1.5} aria-hidden="true" /></td>
          <th scope="row"><span data-testid="contract-history-identity" className={styles["contract-history-identity"]}><SemanticMark identity={contractIdentity(effect)} /><span title={effect.label}>{effect.label}</span></span></th>
          <td><span className={styles["contract-history-owner"]} title={change.owner}>{change.owner}</span></td><td><span className={styles["contract-change-status"]} data-status={change.status}>{CHANGE_LABELS[change.status]}</span></td><td className={styles["contract-history-summary"]} title={changeSummary(change)}>{changeSummary(change)}</td>
          <td><button type="button" className={styles["contract-inspect-button"]} aria-label={`Inspect ${effect.label} change ${entry.revision}`} aria-expanded={open} aria-controls={detailsId} onClick={() => setExpanded(open ? null : change.instanceId)}>{open ? <ChevronDownIcon /> : <ChevronRightIcon />}</button></td>
        </tr><tr className={styles["contract-history-detail-row"]} id={detailsId} hidden={!open}><td colSpan={6}>{open && <ContractChangeDetails entry={{ ...entry, change }} />}</td></tr></Fragment>;
      })}
    </tbody></table>;
}
