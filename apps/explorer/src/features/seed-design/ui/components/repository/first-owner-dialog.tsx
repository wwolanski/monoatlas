import { Cross2Icon } from "@radix-ui/react-icons";
import { Dialog, IconButton } from "@radix-ui/themes";
import { useState, type ReactElement } from "react";

import { createEmptyRepositoryConfig } from "@explorer/features/seed-design/domain/empty-repository.js";
import { NewOwnerForm } from "@explorer/features/seed-design/ui/components/repository/new-owner-form.js";
import styles from "@explorer/features/seed-design/ui/components/repository/repository-workspace-controls.module.css";

import type { RepositoryModelConfig } from "@monoatlas/analyzer/architecture";

export function FirstOwnerDialog({ open, onOpenChange, onCreate }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (config: RepositoryModelConfig, path: string) => void;
}): ReactElement {
  const [config] = useState(createEmptyRepositoryConfig);
  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Content className={styles.dialog} maxWidth="490px">
      <div className={styles.dialogHeading}>
        <Dialog.Title>Choose your first workspace</Dialog.Title>
        <Dialog.Close><IconButton variant="ghost" color="gray" aria-label="Close first workspace dialog"><Cross2Icon /></IconButton></Dialog.Close>
      </div>
      <Dialog.Description className={styles.description}>Start with an application or a package. You can add more workspaces as the repository takes shape.</Dialog.Description>
      <NewOwnerForm config={config} onCreate={(next, path) => { onCreate(next, path); onOpenChange(false); }} />
    </Dialog.Content>
  </Dialog.Root>;
}
