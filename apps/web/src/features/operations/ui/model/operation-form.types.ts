type OperationItemKind = "command" | "test-topic" | "help-topic" | "plan-topic";

export interface OperationItem {
  id: string;
  command: string;
  title: string;
  description: string;
  group: string;
  topic?: string;
  kind: OperationItemKind;
}

export type OptionValues = Record<string, string | boolean | string[]>;
