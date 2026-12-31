export const httpDecisionKeys = Object.freeze({ cors: "cors", "rate-limit": "rateLimit", helmet: "helmet", multipart: "multipart", jwt: "jwt",
  "openapi-export": "openapiExport", "openapi-publication": "openapiPublication" });

export const httpDecisionIdByField = Object.freeze(Object.fromEntries(Object.entries(httpDecisionKeys).map(([id, field]) => [field, id])));

// The same IDs identify authored choices, their schema and public inspection results.
export const serverExtensionKeys = Object.freeze({ http: "fastify", logging: "logging", schedule: "schedule", workers: "workers" });
export const packageExtensionKeys = Object.freeze({ "package-policy": "enabled", "public-imports": "enforcePublicImports", "ports-and-adapters": "portsAndAdapters", "source-lint": "sourceLint" });
export const portableExtensions = ["backend-integration", "client-state", "server-cache", "ui-state", "workflow-state", "ui", "react"] as const;
export const packageDecisionKeys = Object.freeze({ layout: "layout", layers: "layers", "source-entrypoints": "sourceEntrypoints",
  "allowed-dependencies": "allowedDependencies", "ports-and-adapters-layout": "portsAndAdaptersLayout", "shared-layers": "sharedLayers" });
