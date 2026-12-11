export type { FastifyRouteInspection as BrowserFastifyRouteInspection } from "@monoatlas/analyzer/http";

export interface BrowserOperationArgument {
  name: string;
  description: string;
  required: boolean;
  repeatable: boolean;
}

export interface BrowserOperationOption {
  value?: string;
  description: string;
  repeatable: boolean;
  kind: "boolean" | "number" | "path" | "json-pointer" | "choice" | "text";
  choices?: string[];
}

export type BrowserOperationMutation =
  | { effect: "read" }
  | { effect: "write" }
  | { effect: "conditional"; writeWhen: Array<{ flag: string; present: boolean }> }
  | { effect: "execute"; mayWrite?: boolean }
  | { effect: "operation"; operations: Record<string, BrowserOperationMutation> };

export interface BrowserCommandForm {
  id: string;
  summary: string;
  usage: string;
  arguments: BrowserOperationArgument[];
  requiredOptions?: string[];
}

export interface BrowserOperationCommand {
  group?: string;
  summary: string;
  usage: string;
  arguments: BrowserOperationArgument[];
  options: Record<string, BrowserOperationOption>;
  examples: string[];
  notes: string[];
  mutation: BrowserOperationMutation;
  outputWrites?: boolean;
  forms?: BrowserCommandForm[];
  passthrough?: boolean;
}

export interface BrowserOperationTopic {
  summary: string;
  usage: string[];
  flags?: string[];
  options?: Record<string, BrowserOperationOption>;
  examples: string[];
  notes: string[];
  mutation?: BrowserOperationMutation;
}

export interface BrowserPlanTopic {
  summary: string;
  examples: Array<Record<string, unknown>>;
  notes: string[];
  mutation: BrowserOperationMutation;
}

export interface BrowserOperationCatalog {
  groups: Record<string, string>;
  commands: Record<string, BrowserOperationCommand>;
  topics: {
    tests: Record<string, BrowserOperationTopic>;
    plan: Record<string, BrowserPlanTopic>;
    help: { groups: string[]; output: BrowserOperationTopic };
    output: BrowserOperationTopic;
  };
}

export function loadBrowserOperationCatalog(): Promise<BrowserOperationCatalog>;
