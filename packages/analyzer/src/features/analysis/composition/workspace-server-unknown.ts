import type { WorkspaceGraph, WorkspaceUnknown } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { Application, Server, UnknownEntry } from "#src/features/analysis/composition/workspace-server-analysis.types.js";
import type { Owner } from "#src/features/analysis/domain/evidence-plan.types.js";
type ScopedOwner = Owner & { unitId?: string };
const inside = (parent: string | null | undefined, child: string | null | undefined) => child === parent || (parent === "."
  ? typeof child === "string" && child.length > 0 && !child.startsWith("/") && !child.split("/").some((part) => part === "." || part === "..")
  : typeof child === "string" && child.startsWith(`${parent}/`));

export function unknownAppliesToRule(entry: UnknownEntry, application: Application): boolean {
  const ruleIds = entry.ruleIds ?? (entry.ruleId ? [entry.ruleId] : entry.rule ? [entry.rule] : null);
  if (ruleIds && !ruleIds.includes(application.ruleId)) return false;
  if (["HTTP-007", "HTTP-008", "HTTP-011", "HTTP-012"].includes(application.ruleId) && entry.reachable === false) return false;
  const file = entry.path ?? entry.file;
  const paths = application.paths ?? [];
  const owner = entry.repositoryOwner ?? (typeof entry.owner === "string" ? undefined : entry.owner);
  const scope: ScopedOwner = application.repositoryScope;
  if (owner?.applicationId && scope.applicationId && owner.applicationId !== scope.applicationId) return false;
  if (owner?.workspaceId && scope.workspaceId && owner.workspaceId !== scope.workspaceId) return false;
  if (owner?.unitId && scope.unitId && owner.unitId !== scope.unitId) return false;
  if (file) return paths.some((target) => inside(target, file));
  return true;
}


export function scopedServerGraph(graph: WorkspaceGraph, eligibleFiles: Set<string>, appUnknown: WorkspaceUnknown[]): WorkspaceGraph & {
  edges: (WorkspaceGraph["edges"][number] & { path: string; host: string })[];
  unknown: (WorkspaceUnknown & { path: string | undefined })[];
} {
  return { ...graph,
        edges: (graph?.edges ?? []).filter((edge): edge is typeof edge & { path: string; host: string } => !!edge.path && eligibleFiles.has(edge.path)),
        unknown: appUnknown.map(value => ({ ...value, path: value.path ?? undefined })) };
}

export function serverOpenapiUnknown(app: Server): {
  openapi: { file: string; limitations?: { method: string; url: string; reason: string }[] } | undefined;
  openapiUnknown: { path: string; applicationId: string; method: string; url: string; reason: string }[];
} {
  const joinWorkspacePath = (parent: string, child: string) => parent === "." ? child : `${parent}/${child}`;
  const openapi = (app.architecture.fastify as { openapiEvidence?: {
    file: string; limitations?: {method: string; url: string; reason: string}[];
  }} | undefined)?.openapiEvidence;
  const openapiUnknown = (openapi?.limitations ?? []).map(({ method, url, reason }) => ({
    path: joinWorkspacePath(app.root, openapi!.file), applicationId: app.id, method, url, reason,
  }));
  return { openapi, openapiUnknown };
}

export function relevantGraphUnknown(graph: WorkspaceGraph, app: Server, eligibleFiles: Set<string>): WorkspaceUnknown[] {
  return (graph?.unknown ?? []).filter((entry) => {
    const file = entry.path ?? entry.file;
    if (file && !eligibleFiles.has(file)) return false;
    return entry.workspaceId === app.workspaceId || entry.fromWorkspaceId === app.workspaceId ||
      (typeof entry.owner !== "string" && entry.owner?.applicationId === app.id) || entry.repositoryOwner?.applicationId === app.id;
  });
}


export function serverSourceUnknown(app: Server, files: readonly string[]): { applicationId: string; reason: string }[] {
  return files.length ? [] : [{ applicationId: app.id, reason: "no-owned-server-source-files" }];
}
