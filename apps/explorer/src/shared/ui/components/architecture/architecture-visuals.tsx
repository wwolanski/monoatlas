import { Package } from "lucide-react";
import { type ReactElement } from "react";

import { catalog, semanticIcons } from "@explorer/shared/ui/architecture/model/catalog-presentation.js";
import styles from "@explorer/shared/ui/components/architecture/architecture-visuals.module.css";

import type { SemanticIdentity } from "@monoatlas/analyzer/architecture";

export function SemanticMark({ identity, className = "", testId }: { identity: SemanticIdentity; className?: string; testId?: string }): ReactElement {
  const Icon = semanticIcons[identity.icon] ?? Package;
  return <span className={`${styles.semanticMark} ${className}`.trim()} data-identity-mark data-testid={testId} data-color={identity.color} aria-hidden="true"><Icon data-color={identity.color} data-icon={identity.icon} /></span>;
}

export function ModuleLabel({ id }: { id: string }): ReactElement {
  const module = catalog.modules[id];
  return <span className={styles.moduleIdentityLabel}>{module && <SemanticMark identity={module.identity} className={styles.flowIdentity} />}<span>{module?.label ?? id}</span></span>;
}
