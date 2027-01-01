import { compareArchitectureTransitions, resolveArchitecturePolicyModel } from "@monoatlas/analyzer/architecture";
import { useCallback, useMemo } from "react";

import type { RepositoryEditorState } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";
import { editSeedDesign } from "@web/features/seed-design/application/use-cases/edit-seed-design.js";
import { projectSeedDesign } from "@web/features/seed-design/application/use-cases/project-seed-design.js";
import { repositoryExplorerProject } from "@web/features/seed-design/application/use-cases/repository-explorer-project.js";
import type { SeedDocument, SeedEdit } from "@web/features/seed-design/domain/seed-document.types.js";
import type { useSeedDesign } from "@web/features/seed-design/ui/hooks/application-state/use-seed-design.js";
import { describeSeedEdit } from "@web/features/seed-design/ui/model/seed-edit-presentation.js";

export function useWorkspaceProjection(state: ReturnType<typeof useSeedDesign>, repository: RepositoryEditorState, document: SeedDocument): {
  preview: (edit: SeedEdit) => ReturnType<typeof projectSeedDesign>;
  explorer: ReturnType<typeof repositoryExplorerProject>;
  policyModel: ReturnType<typeof resolveArchitecturePolicyModel>;
  contractEdit: ReturnType<typeof describeSeedEdit>;
  contractTransitions: ReturnType<typeof compareArchitectureTransitions>;
} {
  const preview = useCallback((edit: SeedEdit) => projectSeedDesign(editSeedDesign(document, edit)), [document]);
  const inspectionWorkspaceId = repository.inspection.workspaceId ?? (repository.inspection.owner && "workspaceId" in repository.inspection.owner
    ? repository.inspection.owner.workspaceId : undefined);
  const explorer = useMemo(() => repositoryExplorerProject({ seedProject: repository.seedProject, clientEditable: repository.clientEditable,
    reference: repository.reference, applicationId: repository.inspection.applicationId, packageId: repository.inspection.packageId,
    workspaceId: inspectionWorkspaceId, workspaces: repository.config.workspaces }, state.project), [repository.seedProject, repository.clientEditable,
    repository.reference, repository.inspection.applicationId, repository.inspection.packageId, inspectionWorkspaceId, repository.config.workspaces, state.project]);
  const policyModel = useMemo(() => resolveArchitecturePolicyModel({ references: explorer.project.references }), [explorer.project.references]);
  const contractEdit = useMemo(() => describeSeedEdit(state.lastChange), [state.lastChange]);
  const contractTransitions = useMemo(() => {
    const change = state.lastChange;
    if (!change || change.after.error) return [];
    const contract = (projection: typeof change.before) => ({
      architecture: projection.design.architecture,
      applications: projection.design.applications,
      paths: projection.design.paths,
      scaffolding: { version: 1, selection: projection.design.selection },
    });
    const before = contract(change.before);
    const after = contract(change.after);
    const featureNames = [...new Set([...change.before.design.featureNames, ...change.after.design.featureNames])];
    return compareArchitectureTransitions({ before, after, featureNames });
  }, [state.lastChange]);
  return { preview, explorer, policyModel, contractEdit, contractTransitions };
}
