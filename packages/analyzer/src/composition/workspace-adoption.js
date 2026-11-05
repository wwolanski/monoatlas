import { parse } from "yaml";

import { buildWorkspaceAdoptionProposal } from "#src/application/changes/propose-workspace-adoption.js";
import { detectRepositoryLayout } from "#src/infrastructure/configuration/repository-layout.js";
import { inspectWorkspaceAdoption } from "#src/infrastructure/repository/workspace-adoption.js";
import { getScaffoldFiles } from "#src/infrastructure/workspace/scaffold.js";

/** Read-only proposal for adopting an existing repository as a RepoAtlas workspace. */
export function proposeWorkspaceAdoption({ root, mapping } = {}) {
  if (typeof root !== "string" || root.trim() === "") throw new TypeError("Workspace adoption requires a repository root path.");
  const inventory = inspectWorkspaceAdoption(root);
  const proposal = buildWorkspaceAdoptionProposal({ inventory, mapping });
  const rootDependencies = Object.keys({
    ...(inventory.rootPackage?.dependencies ?? {}),
    ...(inventory.rootPackage?.devDependencies ?? {}),
    ...(inventory.rootPackage?.peerDependencies ?? {}),
  });
  const reactCandidates = inventory.candidates.filter(({ dependencies }) =>
    dependencies.some((dependency) => ["react", "react-dom", "react-native"].includes(dependency)));
  const rootIsReact = ["react", "react-dom", "react-native"].some((name) => rootDependencies.includes(name));
  const hasOneUnambiguousReactOwner = inventory.customRoots.unmanagedScopes.length === 0 &&
    (rootIsReact ? inventory.candidates.length === 0 :
      reactCandidates.length === 1 && inventory.candidates.length === 1 && reactCandidates[0].workspacePatternMatch);
  if (!hasOneUnambiguousReactOwner) return proposal;

  const layout = detectRepositoryLayout(inventory.root);
  proposal.configCandidate = parse(getScaffoldFiles(inventory.root, layout)["config.yaml"]);
  proposal.candidateStatus = "proposed";
  proposal.tasks = proposal.tasks.map((task) => ({
    ...task,
    status: task.status === "required" ? "review" : task.status,
  }));
  proposal.tasks = proposal.tasks.filter(({ id }) => !id.startsWith("assign:"));
  proposal.tasks.push({ id: "review-canonical-config", status: "review",
    message: "Review the complete canonical configuration candidate, then save it as .repoatlas/config.yaml." });
  if (rootIsReact) {
    proposal.suggestedWorkspaces["."] = {
      root: ".", manifest: "package.json", packageName: inventory.rootPackage?.name ?? null,
      workspacePatternMatch: true,
      assignment: { kind: "application", profile: "react-client" },
      hints: { packageCandidate: false, profileCandidate: "react-client" },
    };
  }
  return proposal;
}
