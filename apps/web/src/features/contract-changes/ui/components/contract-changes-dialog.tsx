import { ArrowRightIcon, ChevronDownIcon, ChevronRightIcon, Cross2Icon } from "@radix-ui/react-icons";
import { Button, Dialog, IconButton } from "@radix-ui/themes";
import { History, Search } from "lucide-react";
import { Fragment, useId, useState, type ReactElement } from "react";

import { SemanticMark } from "@web/shared/ui/components/architecture/architecture-visuals.js";

import styles from "@web/features/contract-changes/ui/components/contract-changes.module.css";
import { ContractEffectChanges } from "@web/features/contract-changes/ui/components/contract-effect-changes.js";
import { ContractTransitionGuidance } from "@web/features/contract-changes/ui/components/contract-transition-guidance.js";
import { CHANGE_LABELS, changeSummary } from "@web/features/contract-changes/ui/model/contract-change-presentation.js";
import type { ContractHistoryEntry } from "@web/features/contract-changes/ui/model/contract-history.types.js";

export function ContractChangesDialog({ history }: { history: readonly ContractHistoryEntry[] }): ReactElement {
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);
  const id = useId();
  const query = search.trim().toLowerCase();
  const entries = history.filter(({ edit, changes, transitions }) => `${edit.label} ${edit.owner} ${edit.summary} ${changes.map((change) => `${change.after?.label ?? change.before?.label} ${change.owner} ${CHANGE_LABELS[change.status]} ${changeSummary(change)}`).join(" ")} ${transitions.flatMap(({ contractTransition }) => contractTransition ? [contractTransition.id, ...contractTransition.tasks.flatMap(({ code, message }) => [code, message])] : []).join(" ")}`.toLowerCase().includes(query));
  const effectCount = history.reduce((count, entry) => count + entry.changes.length, 0);
  const transitionCount = history.reduce((count, entry) => count + entry.transitions.length, 0);
  return <Dialog.Root>
    <Dialog.Trigger><Button className={styles.triggerRoot} variant="surface" color="gray" aria-label="Contract changes"><History size={14} />Contract changes{history.length > 0 && <span className={styles["contract-changes-count"]} aria-hidden="true">{history.length}</span>}<ArrowRightIcon /></Button></Dialog.Trigger>
    <Dialog.Content maxWidth="1080px" className={styles.dialogRoot}>
      <header className={styles["contract-history-heading"]}><div><span className={styles["contract-history-eyebrow"]}><History size={14} />SESSION HISTORY</span><Dialog.Title mb="2">Contract changes</Dialog.Title><Dialog.Description className={styles["contract-history-description"]}>Each edit appears once. Expand it to review the contracts it changed.</Dialog.Description></div><Dialog.Close><IconButton variant="ghost" color="gray" aria-label="Close contract changes"><Cross2Icon /></IconButton></Dialog.Close></header>
      <div className={styles["contract-history-tools"]}><span>{history.length} {history.length === 1 ? "edit" : "edits"}<span className={styles["contract-history-dot"]}>·</span>{effectCount} contract {effectCount === 1 ? "change" : "changes"}{transitionCount > 0 && <><span className={styles["contract-history-dot"]}>·</span>{transitionCount} transition {transitionCount === 1 ? "guide" : "guides"}</>}<span className={styles["contract-history-dot"]}>·</span>Newest first</span><label className={styles["contract-history-search"]}><Search size={14} /><input type="search" aria-label="Search contract changes" placeholder="Find an edit, contract or feature…" value={search} onChange={(event) => setSearch(event.target.value)} /></label></div>
      <div className={styles["contract-history-scroll"]}><table className={[styles["contract-history-table"], styles["contract-edit-table"]].join(" ")}><caption className={styles.visuallyHidden}>Contract change history</caption><thead><tr><th scope="col">Edit</th><th scope="col">Changed option</th><th scope="col">Owner</th><th scope="col">Summary</th><th scope="col">Contracts</th><th scope="col"><span className={styles.visuallyHidden}>Inspect</span></th></tr></thead><tbody>
        {entries.map((entry) => {
          const { edit, revision, changes, transitions } = entry;
          const open = expanded === revision;
          const detailsId = `${id}-edit-${revision}`;
          return <Fragment key={revision}><tr className={styles["contract-history-row"]} data-contract-edit={revision} data-expanded={open}>
            <td>#{revision}</td><th scope="row"><span data-testid="contract-history-identity" className={styles["contract-history-identity"]}><SemanticMark identity={edit.identity} /><span title={edit.label}>{edit.label}</span></span></th>
            <td><span className={styles["contract-history-owner"]} title={edit.owner}>{edit.owner}</span></td><td className={styles["contract-history-summary"]} title={edit.summary}>{edit.summary}</td><td><span className={styles["contract-edit-count"]}>{changes.length ? `${changes.length} affected` : transitions.length ? "Transition guidance" : "0 affected"}</span></td>
            <td><button type="button" className={styles["contract-inspect-button"]} aria-label={`Inspect edit ${revision}`} aria-expanded={open} aria-controls={detailsId} onClick={() => setExpanded(open ? null : revision)}>{open ? <ChevronDownIcon /> : <ChevronRightIcon />}</button></td>
          </tr><tr className={[styles["contract-history-detail-row"], styles["contract-edit-detail-row"]].join(" ")} id={detailsId} hidden={!open}><td colSpan={6}>{open && <>
            {changes.length > 0 && <ContractEffectChanges entry={entry} />}
            <ContractTransitionGuidance transitions={transitions} />
          </>}</td></tr></Fragment>;
        })}
        {!entries.length && <tr><td colSpan={6}><div className={styles["contract-history-empty"]}><History size={28} /><h3>{history.length ? "No matching changes" : "No contract changes yet"}</h3><p>{history.length ? "Try another contract name, feature or value." : "Update an architecture option to see its contract changes here."}</p></div></td></tr>}
      </tbody></table></div>
      <footer className={styles["contract-history-footer"]}><span>Current session · History clears when you reload.</span><Dialog.Close><Button variant="soft" color="gray" size="2">Done</Button></Dialog.Close></footer>
    </Dialog.Content>
  </Dialog.Root>;
}
