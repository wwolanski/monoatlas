import { seedDataFingerprint } from "#src/features/architecture/primitives.js";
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

export function subjectKey(path: string): string {
  const relative = path.replaceAll("\\", "/");
  if (!relative || /^(?:\/|[a-z]:)/i.test(relative) || relative.includes("\0")) {
    throw new TypeError("Expected repository-relative subject");
  }
  const segments: string[] = [];
  for (const part of relative.split("/")) {
    if (!part || part === ".") continue;
    if (part !== "..") segments.push(part);
    else if (!segments.pop()) throw new TypeError("Subject escapes repository");
  }
  return segments.join("/") || ".";
}

function ownerKey(owner: Owner): string | null {
  if (owner.kind === "repository") return "repository";
  const id = owner.applicationId ?? owner.packageId ?? owner.technicalId;
  return id ? [owner.kind, id].join(":") : null;
}

export function workspaceFor(owners: Workspace[], owner?: Owner | string | null): string | null {
  if (!owner) return null;
  const key = typeof owner === "string" ? owner : ownerKey(owner);
  if (!key) return null;
  const matches = owners.filter((node) => {
    if (!node.owner) return false;
    if (typeof owner !== "string" && owner.workspaceId && owner.workspaceId !== node.id) return false;
    return key === ownerKey(node.owner) || (typeof owner !== "string" && owner.kind === "business-unit" &&
      owner.applicationId === node.owner.applicationId && owner.workspaceId === node.id);
  });
  return matches.length === 1 ? matches[0]?.id ?? null : null;
}

export function executorKey({ provider, integration, rule }: Executor): string {
  return JSON.stringify([provider, integration, rule]);
}

export function identity(...tuple: unknown[]): string {
  return seedDataFingerprint(tuple);
}

export function freezeEvidencePlan(plan: EvidencePlan): EvidencePlan {
  const seen = new Set<object>();
  function freeze(value: unknown): void {
    if (!value || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    for (const entry of Object.values(value)) freeze(entry);
    Object.freeze(value);
  }
  const copy = structuredClone(plan);
  freeze(copy);
  return copy;
}
