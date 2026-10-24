import { ContractChangesDialog } from "@web/features/contract-changes/ui/components/contract-changes-dialog.js";
import { useContractHistory } from "@web/features/contract-changes/ui/hooks/ui-state/use-contract-history.js";

import type { ArchitecturePolicyModel } from "@repoatlas/analyzer/architecture";
import type { ArchitectureEdit } from "@web/shared/ui/architecture/model/architecture-edit.types.js";
import type { ReactElement } from "react";

export function ContractChangesFeature({ model, edit }: { model: ArchitecturePolicyModel; edit: ArchitectureEdit | null }): ReactElement {
  const history = useContractHistory(model, edit);
  return <ContractChangesDialog history={history} />;
}
