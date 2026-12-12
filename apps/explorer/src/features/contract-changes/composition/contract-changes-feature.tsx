import { ContractChangesDialog } from "@explorer/features/contract-changes/ui/components/contract-changes-dialog.js";
import { useContractHistory } from "@explorer/features/contract-changes/ui/hooks/ui-state/use-contract-history.js";

import type { ArchitectureEdit } from "@explorer/shared/ui/architecture/model/architecture-edit.types.js";
import type { ArchitectureChangeComparison, ArchitecturePolicyModel } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

export function ContractChangesFeature({ model, edit, transitions }: {
  model: ArchitecturePolicyModel;
  edit: ArchitectureEdit | null;
  transitions: readonly ArchitectureChangeComparison[];
}): ReactElement {
  const history = useContractHistory(model, edit, transitions);
  return <ContractChangesDialog history={history} />;
}
