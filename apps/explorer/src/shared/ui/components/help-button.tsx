import { InfoCircledIcon } from "@radix-ui/react-icons";
import { IconButton, Popover, Tooltip } from "@radix-ui/themes";

import styles from "@explorer/shared/ui/components/fields.module.css";

import type { ReactElement, ReactNode } from "react";

export function HelpButton({ label, heading, children }: { label: string; heading: ReactNode; children: ReactNode }): ReactElement {
  return <Popover.Root>
    <Tooltip content={label}><Popover.Trigger>
      <IconButton type="button" size="1" color="gray" variant="ghost" aria-label={label}><InfoCircledIcon /></IconButton>
    </Popover.Trigger></Tooltip>
    <Popover.Content size="1" maxWidth="300px" side="bottom" align="start" aria-label={label} className={styles.helpContent}>
      <strong>{heading}</strong><p>{children}</p>
    </Popover.Content>
  </Popover.Root>;
}
