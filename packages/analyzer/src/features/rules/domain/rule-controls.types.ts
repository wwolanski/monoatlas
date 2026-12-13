export interface RuleControl {
  enabled: boolean;
  exceptions: string[];
  severity: "info" | "warning" | "error" | null;
  options: Record<string, unknown>;
}
