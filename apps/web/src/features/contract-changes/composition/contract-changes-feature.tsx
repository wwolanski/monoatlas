import { ContractChangesDialog } from "@web/features/contract-changes/ui/components/contract-changes-dialog.js";
import { useContractHistory } from "@web/features/contract-changes/ui/hooks/ui-state/use-contract-history.js";

import type { ArchitectureChangeComparison, ArchitecturePolicyModel } from "@monoatlas/analyzer/architecture";
import type { ArchitectureEdit } from "@web/shared/ui/architecture/model/architecture-edit.types.js";
import type { ReactElement } from "react";

export function ContractChangesFeature({ model, edit, transitions }: {
  model: ArchitecturePolicyModel;
  edit: ArchitectureEdit | null;
  transitions: readonly ArchitectureChangeComparison[];
}): ReactElement {
  const history = useContractHistory(model, edit, transitions);
  return <ContractChangesDialog history={history} />;
}
