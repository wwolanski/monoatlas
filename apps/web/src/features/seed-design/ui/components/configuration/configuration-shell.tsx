import { useEffect, type ReactElement, type ReactNode, type Ref } from "react";

import { Entity } from "@web/shared/ui/components/entity.js";
import { SidebarHeading } from "@web/shared/ui/components/sidebar-heading.js";

import layout from "@web/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import policy from "@web/features/seed-design/ui/components/configuration/configuration-policy-effects.module.css";
import styles from "@web/features/seed-design/ui/components/configuration/learn.module.css";

const shortcutLabels = { project: "Project", tests: "Tests", seed: "Seed" };
type Shortcut = keyof typeof shortcutLabels;
const defaultShortcuts: Shortcut[] = ["project", "tests"];

export function ConfigurationShell({ status, scope, disabled, controls, selected, shortcuts = defaultShortcuts, onSelect, onDismiss, children, detail }: {
  status?: ReactNode;
  scope?: ReactNode;
  disabled?: boolean;
  controls?: Ref<HTMLFieldSetElement>;
  selected?: string;
  shortcuts?: Shortcut[];
  onSelect: (key: Shortcut, trigger: HTMLButtonElement) => void;
  onDismiss: () => void;
  children: ReactNode;
  detail: ReactNode;
}): ReactElement {
  const open = Boolean(detail);
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) onDismiss();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [open, onDismiss]);

  return <div className={layout["configuration-panels"] + " " + policy.configurationPanels} data-detail-open={open} data-repository-workspace="true">
    <div className={layout["configuration-shell"]} data-testid="configuration-shell">
      <SidebarHeading page="structure">{status}</SidebarHeading>
      <div className={styles.scroller}>
        {scope}
        <fieldset ref={controls} disabled={disabled} className={styles.body}>
          <div className={styles.quick}>
            {shortcuts.map((id) => <button type="button" key={id} data-setting={id} aria-expanded={selected === id}
              onClick={(event) => onSelect(id, event.currentTarget)}>
              <Entity kind={id} size={23} />{shortcutLabels[id]}
            </button>)}
          </div>
          {children}
        </fieldset>
      </div>
    </div>
    {detail}
  </div>;
}
