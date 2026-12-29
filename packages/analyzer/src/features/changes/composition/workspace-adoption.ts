import { buildWorkspaceAdoptionProposal } from "#src/features/changes/application/propose-workspace-adoption.js";
import type { Mapping } from "#src/features/changes/application/propose-workspace-adoption.types.js";
import { inspectWorkspaceAdoption } from "#src/features/changes/infrastructure/repository/workspace-adoption.js";
import { readConfigurationFiles } from "#src/features/configuration/node.js";
import { getScaffoldFiles } from "#src/features/seed/workspace.js";

/** Read-only proposal for adopting an existing repository as a MonoAtlas workspace.
 * @param {{ root: string, mapping?: object }} options
 */
export function proposeWorkspaceAdoption({ root, mapping }: { root?: string; mapping?: Mapping } = {}): ReturnType<typeof buildWorkspaceAdoptionProposal> {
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

  const scaffold = getScaffoldFiles(inventory.root, inventory.layout, inventory.selection);
  const files = Object.fromEntries<string>(Object.entries(scaffold)
    .filter(([file]) => file === "config.yaml" || file.startsWith("config/"))
    .map(([file, contents]) => [`.monoatlas/${file}`, contents]));
  proposal.configCandidate = readConfigurationFiles((file) => files[file]).authored;
  proposal.configurationFiles = files;
  Object.assign(proposal, { candidateStatus: "proposed" });
  proposal.tasks = proposal.tasks.map((task) => ({
    ...task,
    status: task.status === "required" ? "review" : task.status,
  }));
  proposal.tasks = proposal.tasks.filter(({ id }) => !id.startsWith("assign:"));
  proposal.tasks.push({ id: "review-canonical-config", status: "review",
    message: "Review the complete candidate and its configuration files before running matlas init." });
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
