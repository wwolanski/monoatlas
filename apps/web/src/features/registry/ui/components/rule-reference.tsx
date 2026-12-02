
import { Cross2Icon, OpenInNewWindowIcon } from "@radix-ui/react-icons";
import { Badge, Button, Dialog, IconButton, Link, Tooltip } from "@radix-ui/themes";
import { type ReactElement } from "react";

import { workspaceRoutes } from "@web/shared/lib/workspace-routes.js";

import { getRegistryRows } from "@web/features/registry/domain/registry-data.js";
import styles from "@web/features/registry/ui/components/registry-page.module.css";
import { RuleIcon } from "@web/features/registry/ui/components/rule-icon.js";
import { RuleInspector } from "@web/features/registry/ui/components/rule-inspector.js";
import { ruleTitle } from "@web/features/registry/ui/model/registry-catalog.js";
import { ruleColor } from "@web/features/registry/ui/model/registry-colors.js";

import type { RenderRuleReference } from "@web/shared/ui/rule-reference.types.js";

const rules = new Map(getRegistryRows().map((row) => [row.code, row]));

/** A catalog-owned rule preview usable from other features through the public API. */
export function RuleReference({ code, presentation }: { code: string; presentation?: Parameters<RenderRuleReference>[1] }): ReactElement {
  const row = rules.get(code);
  if (!row) return <span className={styles["rule-reference-unavailable"]}>{code} · Description unavailable</span>;
  const color = ruleColor(row);
  const templated = row.summary.includes("{{");
  const title = ruleTitle(row);
  const trigger = <Dialog.Trigger><button type="button" className={`${styles["rule-reference"]} ${presentation?.layout === "compact" ? styles["rule-reference-compact"] : ""}`}
    data-muted={presentation?.muted || undefined} aria-label={`Read ${code}: ${title}`}>
    <RuleIcon row={row} /><code style={{ color: presentation?.muted ? "var(--gray-10)" : `var(--${color}-11)` }}>{code}</code><span>{title}</span>
  </button></Dialog.Trigger>;
  return <Dialog.Root>
    {presentation?.layout === "compact" ? trigger : <Tooltip content={<span><strong>{title}</strong><br />{row.kind === "project-validation" ? "Project validation" : "Rule"} · {row.family} · {row.subject}</span>}
      delayDuration={250} maxWidth="340px">{trigger}</Tooltip>}
    <Dialog.Content className={styles["rule-reference-dialog"]} width="760px" maxWidth="calc(100vw - 64px)" height="min(760px, calc(100dvh - 64px))">
      <div className={styles["rule-reference-header"]}>
        <RuleIcon row={row} />
        <div className={styles["rule-reference-heading"]}>
          <div className={styles["rule-reference-category"]}><Badge color={color} variant="soft">{row.directoryLabel}</Badge></div>
          <Dialog.Title>{code} · {title}</Dialog.Title>
        </div>
        <Dialog.Close><IconButton variant="ghost" color="gray" aria-label="Close rule details"><Cross2Icon /></IconButton></Dialog.Close>
      </div>
      <div className={styles["rule-reference-message"]} style={{ borderColor: `var(--${color}-6)`, backgroundColor: `var(--${color}-2)` }}>
        <span className={styles["rule-reference-message-label"]} style={{ color: `var(--${color}-11)` }}>{templated ? "Finding template" : "Requirement"}</span>
        <Dialog.Description size="3" weight="medium">{row.summary || title}</Dialog.Description>
      </div>
      <RuleInspector row={row} showHeading={false} />
      <div className={styles["rule-reference-footer"]}><Link color={color} href={`${workspaceRoutes.rules}?rule=${encodeURIComponent(code)}`}>Open in rule catalog <OpenInNewWindowIcon aria-hidden="true" /></Link><Dialog.Close><Button color={color} variant="soft">Done</Button></Dialog.Close></div>
    </Dialog.Content>
  </Dialog.Root>;
}
