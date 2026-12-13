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
  expect(ruleWorkspaces({ code, executors: [...server, ...client, ...server] })).toEqual(["client", "server"]);
});

it("uses the operation, consumer, environment and artifact owner checks for system contracts", () => {
  const scopes = new Map(getRuleGuide().map(({ code, possibleWorkspaces }) => [code, possibleWorkspaces]));
  expect(scopes.get("API-008")).toEqual(["server"]);
  expect(scopes.get("API-009")).toEqual(["client", "server"]);
  expect(scopes.get("ENV-001")).toEqual(["client"]);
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
