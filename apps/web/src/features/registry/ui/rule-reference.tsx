import { Cross2Icon, OpenInNewWindowIcon } from "@radix-ui/react-icons";
import { Badge, Button, Dialog, IconButton, Link, Tooltip } from "@radix-ui/themes";
import { type ReactElement } from "react";

import { getRegistryRows } from "@web/features/registry/domain/registry-data.js";
import { ruleColor } from "@web/features/registry/ui/model/registry-colors.js";
import { RuleIcon } from "@web/features/registry/ui/rule-icon.js";
import { RuleInspector } from "@web/features/registry/ui/rule-inspector.js";
import "@web/features/registry/ui/registry.css";

const rules = new Map(getRegistryRows().map((row) => [row.code, row]));

/** A catalog-owned rule preview usable from other features through the public API. */
export function RuleReference({ code }: { code: string }): ReactElement {
  const row = rules.get(code);
  if (!row) return <span className="rule-reference-unavailable">{code} · Description unavailable</span>;
  const color = ruleColor(row);
  return <Dialog.Root>
    <Tooltip content={<span><strong>{row.summary || row.displayName}</strong><br />{row.kind === "project-validation" ? "Project validation" : "Rule"} · {row.family} · {row.subject}<br /><span>Click for the full explanation and configuration.</span></span>} delayDuration={250} maxWidth="340px">
      <Dialog.Trigger>
        <button type="button" className="rule-reference" aria-label={`Read ${code}: ${row.summary || row.displayName}`}>
          <RuleIcon row={row} /><code style={{ color: `var(--${color}-11)` }}>{code}</code><span>{row.summary || row.displayName}</span>
        </button>
      </Dialog.Trigger>
    </Tooltip>
    <Dialog.Content className="rule-reference-dialog" width="760px" maxWidth="calc(100vw - 64px)" height="min(760px, calc(100dvh - 64px))">
      <div className="dialog-heading">
        <RuleIcon row={row} />
        <div className="rule-reference-heading">
          <div className="rule-reference-category"><Badge color={color} variant="soft">{row.directoryLabel}</Badge></div>
          <Dialog.Title>{code} · {row.summary || row.displayName}</Dialog.Title>
        </div>
        <Dialog.Close><IconButton variant="ghost" color="gray" aria-label="Close rule details"><Cross2Icon /></IconButton></Dialog.Close>
      </div>
      <div className="rule-reference-message" style={{ borderColor: `var(--${color}-6)`, backgroundColor: `var(--${color}-2)` }}>
        <span className="section-label" style={{ color: `var(--${color}-11)` }}>Requirement</span>
        <Dialog.Description size="3" weight="medium">{row.summary}</Dialog.Description>
      </div>
      <RuleInspector row={row} showHeading={false} />
      <div className="rule-reference-footer"><Link color={color} href={`./index.html?rule=${encodeURIComponent(code)}`}>Open in rule catalog <OpenInNewWindowIcon aria-hidden="true" /></Link><Dialog.Close><Button color={color} variant="soft">Done</Button></Dialog.Close></div>
    </Dialog.Content>
  </Dialog.Root>;
}
