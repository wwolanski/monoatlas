import { expect, it } from "vitest";

import { executorProducer, ruleWorkspaces } from "#src/features/rules/domain/registry/executor-routing.js";
import { getRuleGuide, getRuleInspection } from "@monoatlas/analyzer/architecture";

it("requires a real execution route for every catalog entry, including repository checks", () => {
  for (const { code, possibleWorkspaces } of getRuleGuide()) {
    const { executors } = getRuleInspection(code).rule;
    const repository = executors.some((executor) => executorProducer(code, executor, "repository") === "repository");
    expect(possibleWorkspaces.length > 0 || repository, code).toBe(true);
    expect(new Set(possibleWorkspaces).size, code).toBe(possibleWorkspaces.length);
  }
});

it("uses the union of executor routes even for a new ID with no category or tags", () => {
  const server = getRuleInspection("SCHEDULE-001").rule.executors;
  const client = getRuleInspection("REACT-003").rule.executors;
  const code = "EXAMPLE-001";
  expect(ruleWorkspaces({ code, executors: server })).toEqual(["server"]);
  expect(ruleWorkspaces({ code, executors: [...server, ...client, ...server] })).toEqual(["client", "server", "package"]);
});

it("uses the operation, consumer, environment and artifact owner checks for system contracts", () => {
  const scopes = new Map(getRuleGuide().map(({ code, possibleWorkspaces }) => [code, possibleWorkspaces]));
  expect(scopes.get("API-008")).toEqual(["server"]);
  expect(scopes.get("API-009")).toEqual(["client", "server", "package"]);
  expect(scopes.get("ENV-001")).toEqual(["client"]);
  expect(scopes.get("ENV-002")).toEqual(["client", "package"]);
  expect(scopes.get("ARTIFACT-001")).toEqual(["client", "server", "package"]);
});

it("does not infer an owner from an unknown handler, even beside a recognized executor", () => {
  const unknown = { provider: "monoatlas", integration: "native", rule: "unregistered" };
  const code = "EXAMPLE-002";
  expect(executorProducer(code, unknown, "react-client")).toBeUndefined();
  expect(() => ruleWorkspaces({ code, executors: [...getRuleInspection("REACT-003").rule.executors, unknown] }))
    .toThrow(/Missing architecture element.*EXAMPLE-002/);
  expect(() => ruleWorkspaces({ code, executors: [] })).toThrow(/Missing executor/);
});

it("inherits HTTP operation ownership for every facet, including conditional authentication", () => {
  const guide = getRuleGuide();
  for (const id of ["API-008", "AUTH-001", "AUTH-002"]) {
    expect(guide.find(({ code }) => code === id)?.possibleWorkspaces, id).toEqual(["server"]);
  }
});

it("exposes a supported producer and recognition limit for every advertised profile", () => {
  const profiles = { client: "react-client", server: "node-server", package: "package", repository: "repository" } as const;
  const guide = getRuleGuide();
  const ids = new Set(guide.map(({ code }) => code));
  const related = new Map(guide.map(({ code, relatedRules }) => [code, relatedRules]));
  for (const [left, right] of [["API-001", "BOUNDARY-042"], ["API-001", "API-025"], ["API-003", "API-020"],
    ["BOUNDARY-007", "BOUNDARY-070"], ["BOUNDARY-024", "BOUNDARY-025"], ["TYPESCRIPT-004", "TYPESCRIPT-007"],
    ["TYPESCRIPT-003", "TYPESCRIPT-011"], ["TYPESCRIPT-001", "TYPESCRIPT-009"], ["QUALITY-004", "QUALITY-005"],
    ["QUALITY-006", "TYPESCRIPT-007"], ["IMPORT-003", "BOUNDARY-076"], ["QUALITY-013", "API-005"],
    ["REACT-041", "REACT-022"], ["REACT-041", "REACT-042"]]) {
    expect(related.get(left), left).toContain(right);
    expect(related.get(right), right).toContain(left);
  }
  for (const { code, targets, possibleWorkspaces, relatedRules } of guide) {
    expect(targets.length, code).toBeGreaterThan(0);
    for (const target of targets) {
      expect(target.recognition, code).toBeTruthy();
      expect(target.profiles.length, code).toBeGreaterThan(0);
      for (const profile of target.profiles) {
        expect(executorProducer(code, target, profiles[profile]), code + " " + profile).toBeDefined();
      }
    }
    for (const profile of possibleWorkspaces) {
      expect(targets.some((target) => target.profiles.includes(profile)), code).toBe(true);
    }
    expect(possibleWorkspaces.length > 0 || targets.every((target) =>
      target.profiles.length === 1 && target.profiles[0] === "repository"), code).toBe(true);
    expect(relatedRules.every((id) => id !== code && ids.has(id)), code).toBe(true);
  }
});
