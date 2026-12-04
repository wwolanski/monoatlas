const issueRecord = (field, code, message, relatedFields = []) => ({ field, code, message, relatedFields,
  hint: "Keep system declarations explicit and correct references at their declared owner." });

const normalizedPath = (value) => typeof value === "string" && value.length > 0 && !value.startsWith("/") &&
  !value.includes("\\") && value.split("/").every((part) => part && part !== "." && part !== "..");
const inside = (root, candidate) => candidate === root || candidate.startsWith(`${root}/`);
const ownerRoot = (config, kind, id) => {
  const entry = config[kind]?.[id];
  return entry ? config.workspaces[entry.workspaceId]?.root : null;
};
const applicationProfile = (config, id) => config.applications[id]?.profile?.id;

/** Cross-reference validation for the optional system declaration; pure and filesystem-free. */
export function validateRepositorySystemConfig(config) {
  const system = config.system;
  if (system === undefined) return [];

  const issues = [];
  const add = (field, code, message, relatedFields = []) => issues.push(issueRecord(field, code, message, relatedFields));
  const pathIssue = (field, value, ownerPath = null) => {
    if (!normalizedPath(value)) add(field, "invalid-system-path", "Use a normalized repository-relative path without dot segments.");
    else if (ownerPath && !inside(ownerPath, value)) add(field, "system-path-owner-mismatch", `Path must stay within declared owner root ${ownerPath}.`);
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

  for (const [id, operation] of Object.entries(system.operations)) {
    const field = `system.operations.${id}`;
    const profile = applicationProfile(config, operation.owner);
    if (!profile) add(`${field}.owner`, "unknown-operation-application", `Operation owner ${operation.owner} must name a declared application.`);
    else if (profile !== "node-server") add(`${field}.owner`, "operation-owner-not-server", `Operation owner ${operation.owner} must use the node-server profile.`);
    else if (system.scaffolding && !config.applications[operation.owner].architecture?.fastify) {
      const ownerField = `applications.${operation.owner}.architecture.fastify`;
      add(ownerField, "system-http-required", `The system scaffold requires HTTP for operation ${id}.`, [`${field}.owner`]);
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

  for (const [id, consumer] of Object.entries(system.consumers)) {
    const field = `system.consumers.${id}`;
    const profile = applicationProfile(config, consumer.owner);
    if (!profile) add(`${field}.owner`, "unknown-consumer-application", `Consumer owner ${consumer.owner} must name a declared application.`);
    if (!system.contracts[consumer.contract]) add(`${field}.contract`, "unknown-consumer-contract", `Consumer references undeclared contract ${consumer.contract}.`);
  }

  for (const [id, artifact] of Object.entries(system.artifacts)) {
    const field = `system.artifacts.${id}`;
    const appRoot = ownerRoot(config, "applications", artifact.owner);
    const packageRoot = ownerRoot(config, "packages", artifact.owner);
    if (appRoot && packageRoot) add(`${field}.owner`, "ambiguous-artifact-owner", `Owner ${artifact.owner} names both an application and a package.`);
    const root = appRoot ?? packageRoot;
    if (!root) add(`${field}.owner`, "unknown-artifact-owner", `Artifact owner ${artifact.owner} must name a declared application or package.`);
    pathIssue(`${field}.path`, artifact.path, root);
    for (const [index, source] of artifact.sources.entries()) pathIssue(`${field}.sources.${index}`, source);
  }

  for (const [name, key] of Object.entries(system.environment.keys)) {
    for (const [fieldName, applications] of [["browserExports", key.browserExports], ["browserUses", key.browserUses]]) {
      for (const [index, applicationId] of applications.entries()) {
        const field = `system.environment.keys.${name}.${fieldName}.${index}`;
        const profile = applicationProfile(config, applicationId);
        if (!profile) add(field, "unknown-environment-application", `Browser application ${applicationId} is not declared.`);
        else if (profile !== "react-client") add(field, "environment-owner-not-client", `Browser environment declarations must name a react-client application.`);
      }
    }
  }

  for (const [applicationId, integration] of Object.entries(system.authentication.applications)) {
    if (!config.applications[applicationId]) add(`system.authentication.applications.${applicationId}`, "unknown-authentication-application", `Authentication integration names undeclared application ${applicationId}.`);
    else if (config.applications[applicationId].profile.id !== "node-server") add(`system.authentication.applications.${applicationId}`, "authentication-owner-not-server", "Authentication integration must belong to a node-server application.");
    void integration;
  }
  for (const [operationId, access] of Object.entries(system.authentication.routes)) {
    if (!system.operations[operationId]) add(`system.authentication.routes.${operationId}`, "unknown-authentication-operation", `Access declaration names undeclared operation ${operationId}.`);
    void access;
  }

  return issues;
}

/** Enumerate file inputs that must remain stable while system checks execute. */
export function repositorySystemInputPaths(system) {
  if (!system) return [];
  return [...new Set([
    ...Object.values(system.contracts).flatMap((contract) => Object.values(contract.schemas).map(({ source }) => source)),
    ...Object.values(system.operations).map(({ source }) => source),
    ...Object.values(system.artifacts).flatMap(({ path, sources }) => [path, ...sources]),
  ])].sort();
}
