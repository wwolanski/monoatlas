export type TestExecutionPolicyFact = { file: string; line: number; column: number } & (
  | { kind: "listen"; port: { status: "ephemeral" } | { status: "fixed"; value: number } | { status: "unknown"; reason: string } }
  | { kind: "write"; target: "source-root" | "shared" | "private" | "unknown"; path?: string; reason?: string }
  | { kind: "environment-mutation"; concurrent: "yes" | "no" | "unknown"; reason?: string }
  | { kind: "state-isolation"; ruleId: "TEST-050" | "TEST-051" | "TEST-052"; concurrent: "yes" | "no" | "unknown"; operation: string }
  | { kind: "nested-analysis"; command: "matlas-check" | "other" | "unknown"; args: { status: "complete"; values: readonly string[] } | { status: "incomplete"; reason: string } }
  | { kind: "recognition-unknown"; ruleId: "TEST-038" | "TEST-039" | "TEST-040" | "TEST-041" | "TEST-044" | "TEST-050" | "TEST-051" | "TEST-052"; reason: string }
);
