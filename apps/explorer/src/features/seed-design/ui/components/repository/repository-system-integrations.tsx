import { Badge } from "@radix-ui/themes";
import { ArrowDownLeft, Waypoints } from "lucide-react";

import { PathCode } from "@explorer/shared/ui/components/fields.js";

import styles from "@explorer/features/seed-design/ui/components/repository/repository-designer.module.css";

import type { RepositorySystemConfig } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

export function RepositorySystemIntegrations({ system, applicationId, profile }: {
  system: RepositorySystemConfig | undefined;
  applicationId: string;
  profile: "client" | "server";
}): ReactElement {
  const operations = Object.entries(system?.operations ?? {});
  const contracts = system?.contracts ?? {};
  if (profile === "server") {
    const provided = operations.filter(([, operation]) => operation.owner === applicationId);
    return <section className={styles.apiOperations} aria-label="API operations" data-testid="api-operations">
      {provided.length > 0 && <p className={styles.note}>Each route links a server handler to a shared contract. Clients use the same contract to prepare a request and read the response.</p>}
      {provided.length ? <ul>
        {provided.map(([id, operation]) => {
          const contractId = typeof operation.contract === "string" ? operation.contract : operation.contract.id;
          const contract = contracts[contractId];
          return <li key={id}>
            <div className={styles.apiEndpoint}><Badge color={operation.method === "GET" || operation.method === "HEAD" ? "blue" : "teal"}>{operation.method}</Badge>{" "}<PathCode path={operation.path} /></div>
            <div className={styles.apiContract}>Contract <strong>{contractId}</strong>{contract?.version && <span>v{contract.version}</span>}
              {contract?.owner && <span>in {contract.owner}</span>}</div>
            <span className={styles.note}>Used by {[...new Set(Object.values(system?.consumers ?? {}).filter((consumer) => consumer.contract === contractId).map((consumer) => consumer.owner))].join(", ") || "no declared clients"}</span>
            <PathCode className={styles.apiSource} path={operation.source} />
          </li>;
        })}
      </ul> : <p className={styles.note}>No shared operations yet. Enable HTTP in Runtime to serve routes. To describe an endpoint shared with clients, open Repository settings → System API contracts.</p>}
    </section>;
  }
  const items = Object.entries(system?.consumers ?? {}).filter(([, consumer]) => consumer.owner === applicationId)
      .map(([id, consumer]) => {
        const contractId = consumer.contract;
        const contract = contracts[contractId];
        const relatedOperations = operations.filter(([, operation]) => (typeof operation.contract === "string" ? operation.contract : operation.contract.id) === contractId);
        const providers = [...new Set(relatedOperations.map(([, operation]) => operation.owner))].sort();
        const providerStatus = providers.length > 1 ? `Providers: ${providers.join(", ")}`
          : providers.length === 1 ? `Provider: ${providers[0]}` : "No API operation declared for this contract";
        return { id, contractId, status: providerStatus, contractOwner: contract?.owner,
          version: contract?.version ?? consumer.version, relatedOperations };
      });
  return <section className={styles.systemIntegrations} aria-label="API connections" data-testid="api-connections">
    <div className={styles.systemIntegrationsHeading}>
      <Waypoints size={16} aria-hidden="true" />
      <h3>API connections</h3>
    </div>
    {items.length ? <ul>
      {items.map(({ id, contractId, status, contractOwner, version, relatedOperations }) => <li key={id}>
          <strong>{contractId}</strong>
          <span><ArrowDownLeft size={13} aria-hidden="true" />{status}</span>
          {(contractOwner || version) && <small>{contractOwner ? `Contract package: ${contractOwner}` : ""}{version ? `${contractOwner ? " · " : ""}v${version}` : ""}</small>}
          <ul>{relatedOperations.map(([operationId, operation]) =>
            <li key={operationId}><code>{operation.method} {operation.path}</code></li>)}</ul>
        </li>)}
    </ul> : <p className={styles.note}>No shared API contract yet. Connect a server to choose how this client sends requests. Declare shared operations in Repository settings.</p>}
  </section>;
}
