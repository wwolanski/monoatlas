import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { systemRuleIds } from "#src/domain/architecture/system-rule-applications.js";
import { lintMessageRegistry } from "#src/domain/rules/registry/message-registry.js";
import { RULE_SUBJECTS } from "#src/domain/rules/registry/rule-contract.js";

const repositoryRoot = fileURLToPath(new URL("../../../../../..", import.meta.url));
const mapRoot = path.join(repositoryRoot, "packages/analyzer/tests/fixtures/baselines/atomic-rule-model");
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(mapRoot, name), "utf8"));
const idMap = readJson("m1-id-map.json");
const archInventory = readJson("arch-inventory.json");
const otherInventory = readJson("other-inventory.json");
const idMigrations = JSON.parse(fs.readFileSync(new URL("../../../../src/domain/rules/rule-id-migration.json", import.meta.url), "utf8"));
const activeIds = new Set(Object.values(lintMessageRegistry).flatMap((category) =>
  Object.values(category).map((definition) => definition.code)));
const definitionsById = new Map(Object.values(lintMessageRegistry).flatMap((category) =>
  Object.values(category).map((definition) => [definition.code, definition])));
const sourceEntries = new Map([
  ...archInventory.entries.map((entry) => [entry.id, entry]),
  ...otherInventory.entries.map((entry) => [entry.id, entry]),
]);
const auditKeyFor = (entry, index, isArch) => isArch
  ? `${entry.id}/requirement-${index + 1}`
  : entry.requirements[index].auditKey;
const expectedSources = [];
for (const entry of archInventory.entries) entry.requirements.forEach((_, index) => expectedSources.push(auditKeyFor(entry, index, true)));
for (const entry of otherInventory.entries) entry.requirements.forEach((_, index) => expectedSources.push(auditKeyFor(entry, index, false)));
const mappedSources = idMap.mappings.flatMap((mapping) => mapping.sources.map((source) => source.auditKey));
const mappingForSource = (key) => idMap.mappings.find((mapping) => mapping.sources.some((source) => source.auditKey === key));
const idsForSources = (keys) => keys.map((key) => mappingForSource(key)?.id).sort();
const expectedDeduplications = [
  ["ARCH-001/requirement-1", "ARCH-023/requirement-1"],
  ["ARCH-002/requirement-1", "ARCH-023/requirement-2"],
  ["ARCH-003/requirement-1", "ARCH-023/requirement-3"],
  ["ARCH-004/requirement-1", "ARCH-023/requirement-4"],
  ["ARCH-005/requirement-1", "ARCH-023/requirement-5"],
  ["ARCH-006/requirement-1", "ARCH-023/requirement-7"],
  ["ARCH-010/requirement-1", "ARCH-023/requirement-6"],
  ["ARCH-015/requirement-1", "ARCH-023/requirement-8"],
  ["ARCH-029/requirement-3", "ARCH-033/requirement-2"],
  ["ARCH-029/requirement-2", "ARCH-033/requirement-1"],
  ["DEPS-006/requirement-1", "DEPS-007/requirement-1", "TEST-004/requirement-2"],
  ["DEPS-006/requirement-2", "DEPS-007/requirement-2", "TEST-004/requirement-3"],
  ["DEPS-006/requirement-3", "DEPS-007/requirement-3", "TEST-004/requirement-4"],
  ["DEPS-006/requirement-4", "DEPS-007/requirement-4", "TEST-004/requirement-5"],
  ["DEPS-006/requirement-5", "DEPS-007/requirement-5", "TEST-004/requirement-6"],
  ["STRUCTURE-002/requirement-4", "TEST-003/requirement-3", "TEST-004/requirement-8"],
  ["VITEST-015/requirement-4", "VITEST-016/requirement-1"],
].map((keys) => [...keys].sort());
const actualDeduplications = idMap.deduplications.map((entry) => [...entry.sources].sort());
const oldNonArchIds = new Set(otherInventory.entries.map((entry) => entry.id));
const activeMax = new Map();
for (const id of oldNonArchIds) {
  const [family, number] = id.split("-");
  activeMax.set(family, Math.max(activeMax.get(family) ?? 0, Number(number)));
}

describe("M1 reserved public rule ID map", () => {
  it("maps all 209 audited requirements exactly once to unique targets", () => {
    expect(expectedSources).toHaveLength(209);
    expect(mappedSources).toHaveLength(expectedSources.length);
    expect([...mappedSources].sort()).toEqual([...expectedSources].sort());
    expect(new Set(mappedSources).size).toBe(mappedSources.length);
    expect(new Set(idMap.mappings.map((mapping) => mapping.id)).size).toBe(idMap.mappings.length);
    expect(idMap.counts).toMatchObject({ archAuditRequirements: 66, otherAuditRequirements: 143, distinctMappedRequirements: 186 });
  });

  it("activates allocated successors while keeping retired ARCH IDs inactive", () => {
    const archIds = archInventory.entries.map((entry) => entry.id);
    expect(idMap.mappings.every((mapping) => !mapping.id.startsWith("ARCH-"))).toBe(true);
    for (const id of archIds) expect(activeIds.has(id), id).toBe(false);
    for (const mapping of idMap.mappings.filter((entry) => entry.status !== "preserved")) {
      const activeReplacement = (idMigrations[mapping.id] ?? []).some((id) => activeIds.has(id));
      expect(activeIds.has(mapping.id) || activeReplacement, mapping.id).toBe(true);
    }
    expect(idMap.rules.reservedTargetStatus).toMatch(/reserved for subsequent implementation/);
  });

  it("avoids collisions with retained IDs and reserves contiguous family numbers", () => {
    const allocated = idMap.mappings.filter((mapping) => mapping.status !== "preserved");
    for (const mapping of allocated) expect(oldNonArchIds.has(mapping.id), mapping.id).toBe(false);
    const byFamily = new Map();
    for (const mapping of allocated) {
      const [family, number] = mapping.id.split("-");
      expect(number, mapping.id).toMatch(/^\d{3}$/);
      if (!byFamily.has(family)) byFamily.set(family, []);
      byFamily.get(family).push(Number(number));
    }
    for (const [family, numbers] of byFamily) {
      const sorted = [...numbers].sort((a, b) => a - b);
      const first = (activeMax.get(family) ?? 0) + 1;
      expect(sorted, family).toEqual(Array.from({ length: sorted.length }, (_, index) => first + index));
    }
  });

  it("preserves every one-requirement non-ARCH ID classified for retention", () => {
    const retainable = otherInventory.entries.filter((entry) =>
      entry.requirements.length === 1 && entry.classification !== "split");
    for (const entry of retainable) {
      const key = entry.requirements[0].auditKey;
      expect(mappingForSource(key)?.id, key).toBe(entry.id);
      expect(mappingForSource(key)?.sources.find((source) => source.auditKey === key)?.decision, key).toBe("preserve-public-id");
    }
  });

  it("keeps exactly the M0-approved cross-source deduplications", () => {
    expect(actualDeduplications).toHaveLength(expectedDeduplications.length);
    expect(actualDeduplications.sort((a, b) => a.join("|").localeCompare(b.join("|"))))
      .toEqual(expectedDeduplications.sort((a, b) => a.join("|").localeCompare(b.join("|"))));
    for (const group of expectedDeduplications) expect(new Set(idsForSources(group)).size).toBe(1);
  });

  it("uses production subject enums while preserving each granular M0 subject", () => {
    for (const mapping of idMap.mappings) {
      expect(RULE_SUBJECTS, mapping.id).toContain(mapping.subject);
      expect(mapping.subjectDescription).toEqual(expect.any(String));
      for (const source of mapping.sources) {
        const entry = sourceEntries.get(source.oldId);
        const index = Number(source.auditKey.split("/requirement-")[1]) - 1;
        const requirement = entry.requirements.find((item) => item.auditKey === source.auditKey) ?? entry.requirements[index];
        expect(source.subjectDescription, source.auditKey).toBe(requirement.subject);
      }
    }
  });

  it("keeps registered target family and subject aligned with the detailed map", () => {
    for (const mapping of idMap.mappings) {
      const definition = definitionsById.get(mapping.id);
      if (!definition) continue;
      expect(definition.family, mapping.id).toBe(mapping.family);
      expect(definition.subject, mapping.id).toBe(mapping.subject);
      expect(definition.kind, mapping.id).toBe(mapping.id === "TYPECHECK-001" ? "project-validation" : "rule");
    }
    expect(definitionsById.size).toBe(293);
    expect(systemRuleIds).toHaveLength(6);
    for (const id of systemRuleIds) expect(definitionsById.has(id), id).toBe(true);
    expect(idMap.mappings.find(({ id }) => id === "WEB-001")).toMatchObject({
      family: "BOUNDARY",
      subject: "dependency-edge",
    });
  });
});
