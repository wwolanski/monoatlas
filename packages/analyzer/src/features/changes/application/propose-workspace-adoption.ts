import type { Mapping } from "#src/features/changes/application/propose-workspace-adoption.types.js";
interface Candidate {
  root: string; manifest: string; packageName: string | null; dependencies: string[]; workspacePatternMatch?: boolean;
}
interface Inventory {
  root: string; candidates: Candidate[]; issues: { code: string }[]; manager: unknown;
  rootPackage?: { name?: string } | null; customRoots: object;
}
const APPLICATION_PROFILES = new Set(["react-client", "node-server"]);
const ASSIGNMENT_KINDS = new Set(["application", "package", "unmanaged"]);

function validateMapping(mapping: Mapping | undefined, candidates: Candidate[]): Mapping {
  if (mapping === undefined) return {};
  if (!mapping || typeof mapping !== "object" || Array.isArray(mapping)) {
    throw new TypeError("Workspace adoption mapping must be an object keyed by repository-relative workspace root.");
  }
  const candidateRoots = new Set(candidates.map(({ root }) => root));
  for (const [workspaceRoot, assignment] of Object.entries(mapping)) {
    if (!candidateRoots.has(workspaceRoot)) throw new TypeError(`Workspace adoption mapping references unknown workspace root "${workspaceRoot}".`);
    if (!assignment || typeof assignment !== "object" || Array.isArray(assignment) || !ASSIGNMENT_KINDS.has(assignment.kind)) {
      throw new TypeError(`Workspace adoption mapping for "${workspaceRoot}" must declare kind application, package, or unmanaged.`);
    }
    if (assignment.kind === "application" && !APPLICATION_PROFILES.has(assignment.profile!)) {
      throw new TypeError(`Workspace adoption mapping for application "${workspaceRoot}" must explicitly declare profile react-client or node-server.`);
    }
    if (assignment.kind !== "application" && assignment.profile !== undefined) {
      throw new TypeError(`Workspace adoption mapping for "${workspaceRoot}" may declare a profile only for an application.`);
    }
  }
  return mapping;
}

/** Build an explicit, reviewable proposal from observed repository facts. */
export function buildWorkspaceAdoptionProposal({ inventory, mapping }: { inventory?: Inventory; mapping?: Mapping } = {}): WorkspaceAdoptionProposal {
  if (!inventory || typeof inventory.root !== "string" || !Array.isArray(inventory.candidates)) {
    throw new TypeError("Workspace adoption proposal requires an observed inventory.");
  }
  const assignments = validateMapping(mapping, inventory.candidates);
  const suggestedWorkspaces = Object.fromEntries(inventory.candidates.map((candidate) => {
    const assignment = assignments[candidate.root] ?? null;
    const reactEvidence = candidate.dependencies.some((dependency) => ["react", "react-dom", "react-native"].includes(dependency));
    return [candidate.root, {
      root: candidate.root,
      manifest: candidate.manifest,
      packageName: candidate.packageName,
      workspacePatternMatch: candidate.workspacePatternMatch,
      assignment,
      hints: {
        packageCandidate: candidate.packageName !== null,
        profileCandidate: reactEvidence ? "react-client" : null,
      },
    }];
  }));
  const unknownOrUnmanaged = inventory.candidates.filter(({ root: workspaceRoot }) => {
    const candidate = suggestedWorkspaces[workspaceRoot];
    return !candidate.workspacePatternMatch || candidate.assignment?.kind === "unmanaged" || !candidate.assignment;
  }).map(({ root: workspaceRoot, manifest, packageName, workspacePatternMatch }) => ({
    root: workspaceRoot,
    manifest,
    packageName,
    status: suggestedWorkspaces[workspaceRoot].assignment?.kind === "unmanaged" ? "unmanaged" : !workspacePatternMatch ? "outside-workspace-patterns" : "role-unassigned",
  }));
  const tasks = [
    { id: "review-package-manager", status: inventory.issues.some(({ code }) => ["unsupported-manager", "manager-conflict", "workspace-config"].includes(code)) ? "required" : "review", message: "Review the detected package manager and workspace declarations." },
    { id: "review-custom-roots", status: "required", message: "Confirm detected source, feature, package, and test roots or provide explicit custom paths." },
    ...inventory.candidates.filter(({ root: workspaceRoot }) => !assignments[workspaceRoot]).map(({ root: workspaceRoot }) => ({
      id: `assign:${workspaceRoot}`,
      status: "required",
      workspace: workspaceRoot,
      message: "Choose application, package, or unmanaged ownership; applications also require an explicit supported profile.",
    })),
    { id: "complete-configuration", status: "required", message: "Complete and review all required declarations before using a configuration for analysis." },
  ];
  return {
    apiVersion: "monoatlas.workspace-adoption-proposal/v1",
    root: inventory.root,
    inventory: {
      packageManager: inventory.manager,
      rootPackageName: inventory.rootPackage?.name ?? null,
      candidates: inventory.candidates,
      customRoots: inventory.customRoots,
      issues: inventory.issues,
    },
    suggestedWorkspaces,
    unknownOrUnmanaged,
    configCandidate: null,
    tasks,
  };
}

interface WorkspaceAdoptionProposal {
  apiVersion: string;
  root: string;
  inventory: Pick<Inventory, "candidates" | "customRoots" | "issues"> & {
    packageManager: unknown;
    rootPackageName: string | null;
  };
  suggestedWorkspaces: Record<string, Omit<Candidate, "dependencies"> & {
    assignment: Mapping[string];
    hints: { packageCandidate: boolean; profileCandidate: string | null };
  }>;
  unknownOrUnmanaged: (Pick<Candidate, "root" | "manifest" | "packageName"> & { status: string })[];
  configCandidate: unknown;
  configurationFiles?: Readonly<Record<string, string>>;
  candidateStatus?: string;
  tasks: { id: string; status: string; workspace?: string; message: string }[];
}
