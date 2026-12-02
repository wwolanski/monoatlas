import { JsonContractEditor } from "@web/features/seed-design/ui/components/repository/json-contract-editor.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";

import type { RepositoryApplication, RepositoryModelConfig } from "@repoatlas/analyzer/architecture";
import type { ReactElement } from "react";

export function RepositoryApplicationContract({ config, applicationId, onEdit }: {
  config: RepositoryModelConfig;
  applicationId: string;
  onEdit: (update: (config: RepositoryModelConfig) => RepositoryModelConfig) => string | null | void;
}): ReactElement | null {
  const application = config.applications[applicationId];
  if (!application) return null;

  return <div className={`${styles.editor} ${styles.stack}`}>
    <JsonContractEditor label="Application contract" value={application} onSave={(value) => onEdit((current) => {
      if (!Object.hasOwn(current.applications, applicationId)) return current;
      return { ...current, applications: { ...current.applications, [applicationId]: value as RepositoryApplication } };
    })} />
    <JsonContractEditor label="Rule controls" value={application.rules} onSave={(value) => onEdit((current) => {
      const currentApplication = current.applications[applicationId];
      if (!currentApplication) return current;
      return { ...current, applications: { ...current.applications,
        [applicationId]: { ...currentApplication, rules: value as RepositoryApplication["rules"] } } };
    })} />
  </div>;
}
