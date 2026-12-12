import styles from "@explorer/features/architecture-explorer/ui/components/architecture-explorer.module.css";

export function cx(...values: Array<string | false | null | undefined>): string {
  return values.flatMap((value) => value ? value.split(/\s+/).map((name) => styles[name as keyof typeof styles]).filter(Boolean) : []).join(" ");
}
