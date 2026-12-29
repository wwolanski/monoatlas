export type BrowserOperationMutation =
  | { effect: "read" }
  | { effect: "write" }
  | { effect: "conditional"; writeWhen: Array<{ flag: string; present: boolean }>; match?: "all" | "any" }
  | { effect: "execute"; mayWrite?: boolean }
  | { effect: "operation"; operations: Record<string, BrowserOperationMutation> };

export interface CommandOption {
  value?: string;
  description: string;
}

export interface CommandDefinition {
  group?: string;
  summary: string;
  arguments: { name: string; description: string }[];
  argumentForms?: {
    id: string;
    summary: string;
    usage: string;
    requiredArguments?: number[];
    requiredOptions?: string[];
  }[];
  usage?: string;
  passthrough?: boolean;
  mutation?: BrowserOperationMutation;
  options: Record<string, CommandOption>;
  examples: string[];
  notes: string[];
}
