import { analyzeWorkspace } from "#src/application/analysis/analyze-workspace.js";
import { discoverWorkspaceInventory, workspaceInputFingerprint } from "#src/infrastructure/repository/workspace-inventory.js";
import { observeWorkspaceImports } from "#src/infrastructure/repository/workspace-imports.js";
import { checkWorkspaceGraph } from "#src/infrastructure/repository/checks/workspace-graph.js";
import { discoverWorkspaceProjects } from "#src/infrastructure/typescript/workspace-projects.js";
import { runWorkspaceTools } from "#src/composition/workspace-tools.js";
import { runWorkspaceClientAnalysis } from "#src/composition/workspace-client-analysis.js";
import { runWorkspaceServerAnalysis } from "#src/composition/workspace-server-analysis.js";
import { runWorkspaceSystemAnalysis } from "#src/composition/workspace-system-analysis.js";

export function analyzeRepositoryWorkspace(context) {
  return analyzeWorkspace({ discover: discoverWorkspaceInventory, fingerprint: workspaceInputFingerprint,
    discoverProjects: discoverWorkspaceProjects, observe: observeWorkspaceImports, evaluate: checkWorkspaceGraph,
    runTools: runWorkspaceTools, runClients: runWorkspaceClientAnalysis, runServers: runWorkspaceServerAnalysis,
    runSystem: runWorkspaceSystemAnalysis }, context);
}
