import { ArrowDownLeft, ArrowUpRight, Waypoints } from "lucide-react";

import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";

import type { RepositorySystemConfig } from "@repoatlas/analyzer/architecture";
import type { ReactElement } from "react";

export function RepositorySystemIntegrations({ system, applicationId, profile }: {
  system: RepositorySystemConfig | undefined;
  applicationId: string;
  profile: "client" | "server";
}): ReactElement {
  const operations = Object.entries(system?.operations ?? {});
  const contracts = system?.contracts ?? {};
  const items = profile === "client"
    ? Object.entries(system?.consumers ?? {}).filter(([, consumer]) => consumer.owner === applicationId)
      .map(([id, consumer]) => {
        const contractId = consumer.contract;
        const contract = contracts[contractId];
        const relatedOperations = operations.filter(([, operation]) => typeof operation.contract !== "string" && operation.contract.id === contractId);
        const providers = [...new Set(relatedOperations.map(([, operation]) => operation.owner))].sort();
        const providerStatus = providers.length > 1 ? `Providers: ${providers.join(", ")}`
          : providers.length === 1 ? `Provider: ${providers[0]}` : "No API operation declared for this contract";
        return { id, contractId, status: providerStatus, contractOwner: contract?.owner,
          version: contract?.version ?? consumer.version, relatedOperations };
      })
    : operations.filter(([, operation]) => operation.owner === applicationId)
      .map(([id, operation]) => {
        const contractId = typeof operation.contract === "string" ? operation.contract : operation.contract.id;
        const contract = contracts[contractId];
        return { id, contractId, status: `${operation.method} ${operation.path}`, contractOwner: contract?.owner, version: contract?.version ?? null,
          relatedOperations: [[id, operation] as const] };
      });
  const title = profile === "client" ? "API connections" : "API operations";
  return <section className={styles.systemIntegrations} aria-label={title} data-testid={profile === "client" ? "api-connections" : "api-operations"}>
    <div className={styles.systemIntegrationsHeading}>
      <Waypoints size={16} aria-hidden="true" />
      <h3>{title}</h3>
    </div>
    {items.length ? <ul>
      {items.map(({ id, contractId, status, contractOwner, version, relatedOperations }) => <li key={id}>
          <strong>{contractId}</strong>
          <span>{profile === "client" ? <ArrowDownLeft size={13} aria-hidden="true" /> : <ArrowUpRight size={13} aria-hidden="true" />}{status}</span>
          {(contractOwner || version) && <small>{contractOwner ? `Contract package: ${contractOwner}` : ""}{version ? `${contractOwner ? " · " : ""}v${version}` : ""}</small>}
          {profile === "client" && <ul>{relatedOperations.map(([operationId, operation]) =>
            <li key={operationId}><code>{operation.method} {operation.path}</code></li>)}</ul>}
        </li>)}
    </ul> : <p>{profile === "client" ? "No API connection configured." : "No API operations configured."}</p>}
  </section>;
}
