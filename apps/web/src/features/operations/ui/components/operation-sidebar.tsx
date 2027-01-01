import { ChevronRightIcon } from "@radix-ui/react-icons";
import { BookOpen, Compass, ShieldCheck, SlidersHorizontal, SquareTerminal, Workflow } from "lucide-react";

import { SearchField } from "@web/shared/ui/components/fields.js";
import { navigateListButtons } from "@web/shared/ui/components/list-keyboard.js";
import { SidebarHeading } from "@web/shared/ui/components/sidebar-heading.js";

import styles from "@web/features/operations/ui/components/operations-page.module.css";
import type { OperationItem } from "@web/features/operations/ui/model/operation-form.types.js";

import type { ReactElement } from "react";

const groupIcons = { verify: ShieldCheck, setup: SlidersHorizontal, explore: Compass, change: Workflow, policy: BookOpen, help: BookOpen };

export function OperationSidebar({ search, setSearch, groups, filteredItems, item, selectItem }: {
  search: string; setSearch: (value: string) => void; groups: string[]; filteredItems: OperationItem[];
  item: OperationItem; selectItem: (item: OperationItem) => void;
}): ReactElement {
  return <div className={styles.sidebar}>
    <SidebarHeading page="operations" />
    <div className={styles.sidebarHead}>
      <SearchField label="Search operations" placeholder="Find a command…" value={search} onChange={setSearch} />
    </div>
    <nav className={styles.groupList} aria-label="Operation categories" onKeyDown={navigateListButtons}>
      {groups.map((group) => {
        const GroupIcon = groupIcons[group as keyof typeof groupIcons] ?? SquareTerminal;
        const entries = filteredItems.filter((entry) => entry.group === group);
        return <section className={styles.group} key={group}>
          <h3 className={styles.groupTitle}><GroupIcon size={15} strokeWidth={1.75} aria-hidden="true" />{group}</h3>
          <div className={styles.operationList}>
            {entries.map((entry) => <button type="button" className={styles.operationButton}
              key={entry.id} aria-pressed={item.id === entry.id || (!search && item.command === entry.command)} aria-label={`Select ${entry.title} operation`}
              onClick={() => selectItem(entry)}>
              <span>{entry.title}</span><ChevronRightIcon aria-hidden="true" />
            </button>)}
          </div>
        </section>;
      })}
      {groups.length === 0 && <p className={styles.empty}>No operations match this search.</p>}
    </nav>
  </div>;
}
