import { describe, expect, it } from "vitest";

import { rolesEntrySchemas, evaluateRoles } from "#src/features/architecture/domain/operation-contracts/roles.js";

describe("operation-contract role evaluators", () => {
  it("publishes closed schemas with a file for each non-owner entry", () => {
    for (const [id, schema] of Object.entries(rolesEntrySchemas)) {
      expect(schema.type).toBe("object");
      expect(schema.additionalProperties).toBe(false);
      expect(schema.required).toContain(id === "BOUNDARY-064" ? "hostOperations" : "file");
    }
    const host = rolesEntrySchemas["BOUNDARY-064"];
    expect(host.required).toContain("hostOperations");
    expect(host.oneOf.map(({ required }) => required)).toEqual([["file"], ["uiOwner"]]);
    expect(host.properties.uiOwner.required).toEqual(["applicationId", "feature"]);
  });

  it("reports direct host operations only for UI roles", () => {
    const entry = {};
    const facts = { role: "ui", calls: [{ line: 8, column: 3, view: "UpdateSettings", operation: "installUpdate" }] };
    expect(evaluateRoles("BOUNDARY-064", entry, facts)).toEqual([{
      line: 8, column: 3, values: { view: "UpdateSettings", operation: "installUpdate" },
    }]);
    expect(evaluateRoles("BOUNDARY-064", entry, { ...facts, role: "application" })).toEqual([]);
  });

  it("checks the resolved internal layer before reporting transport errors", () => {
    const entry = { layer: "domain" };
    const call = { line: 6, column: 9, symbol: "makeProfile", errorType: "HttpError" };
    expect(evaluateRoles("BOUNDARY-065", entry, { role: "domain", calls: [call] })).toEqual([{
      line: 6, column: 9, values: { symbol: "makeProfile", errorType: "HttpError", layer: "domain" },
    }]);
    expect(evaluateRoles("BOUNDARY-065", entry, { role: "infrastructure", calls: [call] })).toEqual([]);
    expect(evaluateRoles("BOUNDARY-065", entry, { role: null, calls: [call] })).toEqual([
      { unknown: "The current domain or application layer could not be resolved." },
    ]);
  });

  it("keeps configured bootstrap storage operations out of composition violations", () => {
    const business = { file: "src/database.ts", type: "BusinessDatabase", methods: ["execute"] };
    const readiness = { file: "src/database.ts", type: "BusinessDatabase", methods: ["ping"] };
    const entry = { role: "composition", businessStorage: [business], allowedStorage: [readiness] };
    const facts = { role: "composition", calls: [
      { line: 9, column: 5, entry: "startSnapshotWorker", operation: "execute", resource: "BusinessDatabase", operationKey: "type:src/database.ts#BusinessDatabase.execute" },
      { line: 10, column: 5, entry: "startSnapshotWorker", operation: "ping", resource: "BusinessDatabase", operationKey: "type:src/database.ts#BusinessDatabase.ping" },
    ] };
    expect(evaluateRoles("BOUNDARY-066", entry, facts)).toEqual([{
      line: 9, column: 5, values: { entry: "startSnapshotWorker", operation: "execute", resource: "BusinessDatabase" },
    }]);
    expect(evaluateRoles("BOUNDARY-066", entry, { ...facts, role: "infrastructure" })).toEqual([]);
    expect(evaluateRoles("BOUNDARY-066", entry, { ...facts, role: null })).toEqual([
      { unknown: "The current composition role could not be resolved." },
    ]);
  });

  it("matches only declared policy mappings and does not report a declaration in its assigned layer", () => {
    const entry = { expectedLayer: "domain", policies: [
      { name: "requiredRoleByOperation", operations: ["team:create"], decisions: ["admin"] },
    ] };
    const declaration = { line: 12, column: 7, name: "requiredRoleByOperation", pairs: [
      { operation: "team:create", decision: "admin" }, { operation: "team:list", decision: "member" },
    ] };
    expect(evaluateRoles("PLACEMENT-004", entry, { role: "infrastructure", declarations: [declaration] })).toEqual([{
      line: 12, column: 7, values: { policy: "requiredRoleByOperation", location: "infrastructure", layer: "domain" },
    }]);
    expect(evaluateRoles("PLACEMENT-004", entry, { role: "domain", declarations: [declaration] })).toEqual([]);
    expect(evaluateRoles("PLACEMENT-004", entry, { role: null, declarations: [declaration] })).toEqual([
      { unknown: "The current layer role could not be resolved from the repository model or configured layer paths." },
    ]);
    expect(evaluateRoles("PLACEMENT-004", entry, { role: "infrastructure", declarations: [
      { ...declaration, pairs: [{ operation: "unregistered", decision: "admin" }] },
    ] })).toEqual([]);
  });
});
