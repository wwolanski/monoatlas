export const httpDecisionKeys = Object.freeze({ cors: "cors", "rate-limit": "rateLimit", helmet: "helmet", multipart: "multipart", jwt: "jwt",
  "openapi-export": "openapiExport", "openapi-publication": "openapiPublication" });

export const httpDecisionIdByField = Object.freeze(Object.fromEntries(Object.entries(httpDecisionKeys).map(([id, field]) => [field, id])));
