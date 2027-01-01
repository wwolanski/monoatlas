import { elementSupportsOwner } from "#src/features/architecture/domain/architecture-elements.js";
import type { RepositoryModelConfig, RepositoryModelIssue, RepositorySystemConfig, ServerArchitectureConfig } from "#src/features/architecture/domain/repository-model.types.js";

const issueRecord = (field: string, code: string, message: string, relatedFields: string[] = []) => ({ field, code, message, relatedFields,
  hint: "Keep system declarations explicit and correct references at their declared owner." });

const normalizedPath = (value: unknown) => typeof value === "string" && value.length > 0 && !value.startsWith("/") &&
  !value.includes("\\") && value.split("/").every((part) => part && part !== "." && part !== "..");
const inside = (root: string, candidate: string) => root === "." || candidate === root || candidate.startsWith(`${root}/`);
const ownerRoot = (config: RepositoryModelConfig, kind: "applications" | "packages", id: string) => {
  const entry = config[kind]?.[id];
  return entry ? config.workspaces[entry.workspaceId]?.root : null;
};
const applicationProfile = (config: RepositoryModelConfig, id: string) => config.applications[id]?.profile?.id;

/** Cross-reference validation for the optional system declaration; pure and filesystem-free. */
export function validateRepositorySystemConfig(config: RepositoryModelConfig): RepositoryModelIssue[] {
  const system = config.system;
  if (system === undefined) return [];

  const issues: RepositoryModelIssue[] = [];
  const add = (field: string, code: string, message: string, relatedFields: string[] = []) => issues.push(issueRecord(field, code, message, relatedFields));
  const pathIssue = (field: string, value: string, ownerPath: string | null = null) => {
    if (!normalizedPath(value)) add(field, "invalid-system-path", "Use a normalized repository-relative path without dot segments.");
    else if (ownerPath && !inside(ownerPath, value)) add(field, "system-path-owner-mismatch", `Path must stay within declared owner root ${ownerPath}.`);
  };

  const validateOperations = () => {
    for (const [id, operation] of Object.entries(system.operations)) {
      const field = `system.operations.${id}`;
      const profile = applicationProfile(config, operation.owner);
      if (!profile) add(`${field}.owner`, "unknown-operation-application", `Operation owner ${operation.owner} must name a declared application.`);
      else if (!elementSupportsOwner("httpOperation", profile)) add(`${field}.owner`, "operation-owner-not-server", `Operation owner ${operation.owner} must use the node-server profile.`);
      else if (!(config.applications[operation.owner].architecture as ServerArchitectureConfig | null)?.fastify) {
        const ownerField = `applications.${operation.owner}.architecture.fastify`;
        add(ownerField, "system-http-required", `Enable HTTP to serve declared operation ${id}.`, [`${field}.owner`]);
      }
      pathIssue(`${field}.source`, operation.source, ownerRoot(config, "applications", operation.owner));
      if (operation.path.split("/").some((part) => part === "." || part === "..")) add(`${field}.path`, "invalid-operation-path", "Use a normalized absolute route path without dot segments.");
      const responseStatuses = operation.contract.responseStatuses;
      const hasResponseStatuses = Array.isArray(responseStatuses);
      if (!hasResponseStatuses) {
        add(`${field}.contract.responseStatuses`, "missing-response-status-selector", "Declare responseStatuses as an explicit array, including an empty array when no response schema is declared.");
      }
      const hasResponseSchema = Object.hasOwn(operation.contract.schemas, "response");
      if (hasResponseSchema && hasResponseStatuses && responseStatuses.length === 0) {
        add(`${field}.contract.responseStatuses`, "missing-response-status-selector", "Declare at least one exact response status when the operation declares a response schema.");
      } else if (!hasResponseSchema && hasResponseStatuses && responseStatuses.length > 0) {
        add(`${field}.contract.responseStatuses`, "unexpected-response-status-selector", "Use an empty responseStatuses array when the operation declares no response schema.");
      }
      for (const [index, status] of (hasResponseStatuses ? responseStatuses : []).entries()) {
        if (!Number.isInteger(status) || status < 100 || status > 599) {
          add(`${field}.contract.responseStatuses.${index}`, "invalid-response-status", "Use an explicit integer HTTP status from 100 through 599.");
        }
      }
      const canonical = system.contracts[operation.contract.id];
      if (!canonical) add(`${field}.contract.id`, "unknown-contract-reference", `Operation references undeclared contract ${operation.contract.id}.`);
      else {
        const exports = new Set(Object.values(canonical.schemas).map(({ export: exported }) => exported));
        for (const [role, schemaExport] of Object.entries(operation.contract.schemas)) {
          if (!exports.has(schemaExport)) add(`${field}.contract.schemas.${role}`, "unknown-contract-schema", `Contract ${operation.contract.id} does not declare schema export ${schemaExport}.`);
        }
      }
    }
  };

  for (const [id, contract] of Object.entries(system.contracts)) {
    const field = `system.contracts.${id}`;
    const pkg = config.packages[contract.owner];
    if (!pkg) add(`${field}.owner`, "unknown-contract-package", `Contract owner ${contract.owner} must name a declared package.`);
    else if (pkg.contract?.kind !== "contracts") add(`${field}.owner`, "invalid-contract-package", `Package ${contract.owner} must declare a contracts package contract.`);
    else if (!Object.hasOwn(pkg.contract.entries, contract.publicEntry)) add(`${field}.publicEntry`, "unknown-contract-entry", `Package ${contract.owner} does not declare public entry ${contract.publicEntry}.`);
    const root = ownerRoot(config, "packages", contract.owner);
    const packageEntry = pkg?.contract?.entries?.[contract.publicEntry];
    if (packageEntry && typeof packageEntry.source !== "string") {
      add(`${field}.publicEntry.source`, "missing-contract-entry-source", `Public entry ${contract.publicEntry} must declare its source file.`);
    } else if (packageEntry && root) pathIssue(`${field}.publicEntry.source`, `${root}/${packageEntry.source}`, root);
    for (const [schemaId, schema] of Object.entries(contract.schemas)) {
      const schemaField = `${field}.schemas.${schemaId}`;
      pathIssue(`${schemaField}.source`, schema.source, root);
      if (!/^[$A-Z_a-z][$A-Z_a-z0-9]*$/.test(schema.export)) add(`${schemaField}.export`, "invalid-schema-export", "Use a named JavaScript or TypeScript export identifier.");
    }
  }

  validateOperations();

  for (const [id, consumer] of Object.entries(system.consumers)) {
    const field = `system.consumers.${id}`;
    if (consumer.ownerKind === "package") {
      if (!config.packages[consumer.owner]) add(`${field}.owner`, "unknown-consumer-package", `Consumer owner ${consumer.owner} must name a declared package.`);
    } else {
      const profile = applicationProfile(config, consumer.owner);
      if (!profile || !elementSupportsOwner("apiConsumer", profile)) add(`${field}.owner`, "unknown-consumer-application", `Consumer owner ${consumer.owner} must name a declared application.`);
    }
    if (!system.contracts[consumer.contract]) add(`${field}.contract`, "unknown-consumer-contract", `Consumer references undeclared contract ${consumer.contract}.`);
  }

  for (const [id, artifact] of Object.entries(system.artifacts)) {
    const field = `system.artifacts.${id}`;
    const ownerCollection = artifact.owner.kind === "application" ? "applications" : "packages";
    const root = ownerRoot(config, ownerCollection, artifact.owner.id);
    const profile = artifact.owner.kind === "application" ? applicationProfile(config, artifact.owner.id) : "package";
    if (!root || !profile || !elementSupportsOwner("generatedArtifact", profile)) add(`${field}.owner`, "unknown-artifact-owner", `Artifact owner ${artifact.owner.kind} ${artifact.owner.id} must name a declared owner.`);
    pathIssue(`${field}.path`, artifact.path, root);
    for (const [index, source] of artifact.sources.entries()) pathIssue(`${field}.sources.${index}`, source, root);
  }

  for (const [name, key] of Object.entries(system.environment.keys)) {
    for (const [fieldName, applications] of [["browserExports", key.browserExports], ["browserUses", key.browserUses]] as const) {
      for (const [index, applicationId] of applications.entries()) {
        const field = `system.environment.keys.${name}.${fieldName}.${index}`;
        const profile = applicationProfile(config, applicationId);
        if (!profile) add(field, "unknown-environment-application", `Browser application ${applicationId} is not declared.`);
        else if (!elementSupportsOwner("browserEnvironment", profile)) add(field, "environment-owner-not-client", `Browser environment declarations must name a react-client application.`);
      }
    }
  }

  for (const [applicationId, integration] of Object.entries(system.authentication.applications)) {
    if (!config.applications[applicationId]) add(`system.authentication.applications.${applicationId}`, "unknown-authentication-application", `Authentication integration names undeclared application ${applicationId}.`);
    else if (!elementSupportsOwner("httpOperation", config.applications[applicationId].profile.id)) add(`system.authentication.applications.${applicationId}`, "authentication-owner-not-server", "Authentication integration must belong to a node-server application.");
    void integration;
  }
  for (const [operationId, access] of Object.entries(system.authentication.routes)) {
    if (!system.operations[operationId]) add(`system.authentication.routes.${operationId}`, "unknown-authentication-operation", `Access declaration names undeclared operation ${operationId}.`);
    void access;
  }

  return issues;
}

/** Enumerate file inputs that must remain stable while system checks execute. */
export function repositorySystemInputPaths(system?: RepositorySystemConfig | null): string[] {
  if (!system) return [];
  return [...new Set([
    ...Object.values(system.contracts).flatMap((contract) => Object.values(contract.schemas).map(({ source }) => source)),
    ...Object.values(system.operations).map(({ source }) => source),
    ...Object.values(system.artifacts).flatMap(({ path, sources }) => [path, ...sources]),
  ])].sort();
}
