import type { inspectedElement, RuleApplication } from "#src/features/rules/index.js";

type Element = NonNullable<ReturnType<typeof inspectedElement>>;

export interface Executor {
  provider: string;
  integration: string;
  rule: string;
}

export interface Owner {
  kind: string;
  workspaceId?: string;
  applicationId?: string;
  technicalId?: string;
  packageId?: string;
}

export interface Workspace {
  id: string;
  owner?: Owner | null;
  root: string;
  managed?: boolean;
}

export interface Binding {
  bindingId: string;
  applicationId: string;
  obligationId: string;
  group: string;
  executor: Executor;
  /** Element the executor recognizes and profile of the target owner. */
  element: Element | null;
  profile: string;
  supportsOwner: boolean | null;
  /** The command whose stage selection produced `selected`. */
  command: string;
  /** Explicit command flags participating in stage selection. */
  flags: readonly string[];
  workId: string | null;
  selected: boolean | null;
  enabled: boolean;
  available: boolean | null;
  reason: string | null;
}

export interface Obligation {
  obligationId: string;
  applicationId: string;
  ruleId: string;
  workspaceId: string | null;
  kind: "project" | "paths" | "repository" | "empty";
  keys: readonly string[];
  selector?: Readonly<Record<string, readonly string[]>>;
  selection: string | null;
  controls: RuleApplication["controls"];
}

export interface EvidencePlan {
  fingerprint: string;
  applications: RuleApplication[];
  obligations: Obligation[];
  bindings: Binding[];
  owners: Workspace[];
}
