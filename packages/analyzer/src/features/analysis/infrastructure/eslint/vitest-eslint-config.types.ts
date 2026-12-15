export interface NativeVitestRulePlan {
  code: string;
  rule: string;
  severity: "info" | "warning" | "error";
  options: Record<string, unknown>;
  providerOptions: readonly unknown[];
  typescriptOnly: boolean;
}
