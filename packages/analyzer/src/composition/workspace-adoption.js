import { buildWorkspaceAdoptionProposal } from "#src/application/changes/propose-workspace-adoption.js";
import { inspectWorkspaceAdoption } from "#src/infrastructure/repository/workspace-adoption.js";

/** Read-only proposal for adopting an existing repository as a RepoAtlas workspace. */
export function proposeWorkspaceAdoption({ root, mapping } = {}) {
  if (typeof root !== "string" || root.trim() === "") throw new TypeError("Workspace adoption requires a repository root path.");
  return buildWorkspaceAdoptionProposal({ inventory: inspectWorkspaceAdoption(root), mapping });
}
