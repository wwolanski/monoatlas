import { Button, Dialog, IconButton, Tooltip } from "@radix-ui/themes";
import { Pencil, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";

import styles from "@explorer/features/seed-design/ui/components/repository/server-runtime.module.css";

import type { ReactElement, ReactNode } from "react";

export function RuntimeError({ message }: { message: string | null }): ReactElement | null {
  return message ? <p className={styles.error} role="alert">{message}</p> : null;
}

export function RuntimeFormDialog({ title, description, action, submit = "Save changes", onSave, children }: {
  title: string;
  description: string;
  action: { label: string; edit?: boolean; disabled?: boolean; iconOnly?: boolean };
  submit?: string;
  onSave: (fields: FormData) => string | null;
  children: ReactNode;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return <Dialog.Root open={open} onOpenChange={(next) => {
    setOpen(next);
    if (next) setError(null);
  }}>
    <RuntimeFormTrigger {...action} />
    <Dialog.Content className={styles.dialog} maxWidth="480px">
      <div className={styles.title}><Dialog.Title mb="0">{title}</Dialog.Title>
        <Dialog.Close><IconButton variant="ghost" color="gray" aria-label="Close dialog"><X size={18} /></IconButton></Dialog.Close>
      </div>
      <Dialog.Description size="2" color="gray">{description}</Dialog.Description>
      <form className={styles.form} onChange={() => setError(null)} onSubmit={(event) => {
        event.preventDefault();
        const problem = onSave(new FormData(event.currentTarget));
        setError(problem);
        if (!problem) setOpen(false);
      }}>
        {children}
        <RuntimeError message={error} />
        <div className={styles.dialogActions}>
          <Dialog.Close><Button type="button" color="gray" variant="soft">Cancel</Button></Dialog.Close>
          <Button type="submit">{submit}</Button>
        </div>
      </form>
    </Dialog.Content>
  </Dialog.Root>;
}

function RuntimeFormTrigger({ label, edit = false, disabled = false, iconOnly = false }: {
  label: string;
  edit?: boolean;
  disabled?: boolean;
  iconOnly?: boolean;
}): ReactElement {
  if (iconOnly) return <Tooltip content={label}><Dialog.Trigger>
    <IconButton type="button" aria-label={label} size="1" variant="ghost" color="gray"><Pencil size={14} /></IconButton>
  </Dialog.Trigger></Tooltip>;
  return <Dialog.Trigger><Button type="button" size="1" variant="soft" color={edit ? "gray" : undefined} disabled={disabled}>
    {edit ? <Pencil size={13} /> : <Plus size={14} />}{label}
  </Button></Dialog.Trigger>;
}

export function RuntimeRemove({ label, onRemove, unavailable }: {
  label: string; onRemove: () => void; unavailable?: string;
}): ReactElement {
  if (unavailable) return <Tooltip content={unavailable}><span tabIndex={0} aria-label={unavailable}>
    <IconButton type="button" disabled aria-label={label} size="1" variant="ghost" color="gray"><Trash2 size={14} /></IconButton>
  </span></Tooltip>;
  return <Tooltip content={label}><IconButton type="button" aria-label={label} size="1" variant="ghost" color="gray" onClick={onRemove}><Trash2 size={14} /></IconButton></Tooltip>;
}
