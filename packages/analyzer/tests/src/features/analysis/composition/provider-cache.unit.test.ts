import { expect, it, vi } from "vitest";

import type { ScheduledTask } from "#src/features/analysis/composition/provider-cache.types.js";
import { matchesProviderObservations, recordProviderObservations } from "#src/features/analysis/composition/provider-observations.js";
import { resolveRepositoryConfig } from "#src/features/configuration/domain/resolve-config.js";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { runCachedProviders } from "../../../../../src/features/analysis/composition/provider-cache.js";

type Data = Record<string, unknown>;
type ProviderOutput = Data & {
  diagnostics?: Data[];
  errors?: Data[];
  execution?: Data[];
  records?: Data[];
  record?: Data;
  performance?: Data;
};
type ProviderTask = ScheduledTask;
type ProviderResponse = Awaited<ReturnType<typeof runCachedProviders>>[number];
type CacheEntry = { schemaVersion: number; producerId: string; inputDigest: string; expectedRecordIds: string[]; output: ProviderOutput };
type DispatchContext = Parameters<typeof runCachedProviders>[0]["context"];
type ValidateOutput = Parameters<NonNullable<Parameters<typeof runCachedProviders>[0]["validateExpectedRecords"]>>[1];

type RepositoryPackages = NonNullable<Parameters<typeof repositoryModelConfig>[0]>["packages"];

function resolvedConfig(packages: NonNullable<RepositoryPackages> = []) {
  return resolveRepositoryConfig(repositoryModelConfig({ apps: [], servers: [], packages, unmanaged: [] }), process.cwd());
}

function toolOutput(overrides: Partial<ProviderOutput> = {}): ProviderOutput {
  return {
    diagnostics: [], errors: [],
    execution: [{ executor: { provider: "knip" }, status: "completed", scope: { kind: "repository", coverage: "complete", paths: [] } }],
    limitations: [], performance: { stages: [] }, projects: null,
    ...overrides,
  };
}

function fixture(output: ProviderOutput = toolOutput()) {
  const entries = new Map<string, CacheEntry>();
  const cache = {
    dynamicInputs: null as string | null,
    stats: { bypassed: {} as Record<string, string> },
    get: vi.fn((kind: string, key: string): CacheEntry | undefined => entries.get(`${kind}:${key}`)),
    put: vi.fn((kind: string, key: string, value: CacheEntry): void => { entries.set(`${kind}:${key}`, value); }),
  };
  const task: ProviderTask = { id: "tools", workId: "work-a", inputDigest: "inputs-a",
    context: { toolPart: "knip", expectedRecordIds: ["binding-a"] } };
  const context: DispatchContext = { config: { tooling: { tools: { knip: {} } } } };
  const run = vi.fn((tasks: ProviderTask[]): Promise<ProviderResponse[]> => Promise.resolve(tasks.map(({ id }) => ({ id, output }))));
  return { cache, task, context, run, validateExpectedRecords: () => true };
}

it("stores and reuses only complete records with a stable producer reference", async () => {
  const { cache, task, context, run, validateExpectedRecords } = fixture();
  const first = await runCachedProviders({ tasks: [task], cache, identity: "identity", context, run, validateExpectedRecords });
  expect(first[0].output).toMatchObject({ execution: [expect.objectContaining({ status: "completed" })] });
  expect(cache.put).toHaveBeenCalledOnce();
  const secondRun = vi.fn((tasks: { cached?: { result: ProviderResponse }; id: string }[]) =>
    Promise.resolve(tasks.map(({ cached, id }) => cached?.result ?? { id, output: toolOutput() })));
  const second = await runCachedProviders({ tasks: [task], cache, identity: "identity", context, run: secondRun, validateExpectedRecords });
  expect(secondRun).toHaveBeenCalledWith([expect.objectContaining({ cached: expect.objectContaining({
    producerDigest: expect.any(String),
  }) })]);
  expect(second[0].cacheHit?.producerId).toBeTruthy();
  expect(second[0].output).toEqual(first[0].output);
});

it("caches an empty provider group only when the plan proves that it is empty", async () => {
  const { cache, task, context, validateExpectedRecords } = fixture();
  task.id = "servers";
  task.context = { config: resolvedConfig(), expectedRecordIds: [] };
  const output: ProviderOutput = { diagnostics: [], errors: [], execution: [], server: { applications: [], portsAndAdapters: {} }, unknown: [], limitations: [] };
  const run = vi.fn((tasks: ProviderTask[]): Promise<ProviderResponse[]> => Promise.resolve(tasks.map(({ id }) => ({ id, output }))));
  await runCachedProviders({ tasks: [task], cache, identity: "identity", context, run, validateExpectedRecords });
  expect(cache.put).toHaveBeenCalledOnce();
});

it("rejects empty records for a selected package even when no rule bindings require evidence", async () => {
  const { cache, task, context, run, validateExpectedRecords } = fixture(toolOutput({ execution: [] }));
  task.context = { config: resolvedConfig([{ id: "domain", workspaceId: "domain", root: "packages/domain", name: "@example/domain", capabilities: ["node"] }]),
    ownerWorkspaceIds: ["domain"], toolPart: "packages", expectedRecordIds: [] };
  await runCachedProviders({ tasks: [task], cache, identity: "identity", context, run, validateExpectedRecords });
  expect(cache.put).not.toHaveBeenCalled();
});

it("revalidates empty cache entries against the selected command independently of binding count", async () => {
  const { cache, task, context, run, validateExpectedRecords } = fixture();
  task.context.expectedRecordIds = [];
  task.context.command = "check";
  const request = { tasks: [task], cache, identity: "identity", context, run, validateExpectedRecords };
  await runCachedProviders(request);
  expect(cache.put).toHaveBeenCalledOnce();
  cache.put.mock.calls[0][2].output = toolOutput({ execution: [] });
  await runCachedProviders(request);
  expect(run.mock.calls[1][0][0]).not.toHaveProperty("cached");
  expect(cache.put).toHaveBeenCalledTimes(2);
});

const incompleteOutputs: [string, ProviderOutput][] = [
  ["missing diagnostics", { errors: [], execution: [] }],
  ["missing records", toolOutput({ execution: undefined })],
  ["empty records", toolOutput({ execution: [] })],
  ["failed records", toolOutput({ execution: [{ executor: { provider: "knip" }, status: "failed", scope: { kind: "repository", coverage: "complete", paths: [] } }] })],
  ["unknown record status", toolOutput({ execution: [{ executor: { provider: "knip" }, status: "bogus", scope: { kind: "repository", coverage: "complete", paths: [] } }] })],
  ["provider errors", toolOutput({ errors: [{}] })],
];

it.each(incompleteOutputs)("does not cache %s", async (_label, output) => {
  const { cache, task, context, run, validateExpectedRecords } = fixture(output);
  await runCachedProviders({ tasks: [task], cache, identity: "identity", context, run, validateExpectedRecords });
  expect(cache.put).not.toHaveBeenCalled();
});

it("bypasses dynamic inputs unless the repository declares them", async () => {
  const { cache, task, context, run, validateExpectedRecords } = fixture();
  const knip = context.config.tooling.tools.knip;
  if (!knip) throw new TypeError("Expected the knip tool context.");
  knip.config = "knip.config.ts";
  await runCachedProviders({ tasks: [task], cache, identity: "identity", context, run, validateExpectedRecords });
  expect(cache.stats.bypassed["tools:knip"]).toBe("undeclared-dynamic-inputs");
  expect(cache.put).not.toHaveBeenCalled();
});

it("keeps a partial provider response uncached when a planned binding record is missing", async () => {
  const { cache, task, context } = fixture();
  task.context.expectedRecordIds = ["binding-a", "binding-b"];
  const validateExpectedRecords = (_task: ProviderTask, output: ValidateOutput) => output.execution?.length === 2;
  const run = vi.fn((tasks: ProviderTask[]): Promise<ProviderResponse[]> => Promise.resolve(tasks.map(({ id }) => ({ id,
    output: toolOutput() }))));
  const first = await runCachedProviders({ tasks: [task], cache, identity: "identity", context, run, validateExpectedRecords });
  expect(first[0].cacheHit).toBeUndefined();
  expect(cache.put).not.toHaveBeenCalled();
  await runCachedProviders({ tasks: [task], cache, identity: "identity", context, run, validateExpectedRecords });
  expect(run).toHaveBeenCalledTimes(2);
});

it("bypasses cache reads when the planned record set is absent", async () => {
  const { cache, task, context, run, validateExpectedRecords } = fixture();
  delete task.context.expectedRecordIds;
  await runCachedProviders({ tasks: [task], cache, identity: "identity", context, run, validateExpectedRecords });
  expect(cache.stats.bypassed["tools:knip"]).toBe("missing-expected-records");
  expect(cache.get).not.toHaveBeenCalled();
});

it("replays the exact observed scope without converting limited coverage into a rule pass", async () => {
  const { task, cache, context } = fixture();
  const output = toolOutput({ execution: [{ executor: { provider: "knip", integration: "cli", rule: "knip" },
    owner: { kind: "repository" }, status: "completed", scope: { kind: "repository", paths: [], coverage: "unknown" } }] });
  const run = vi.fn((tasks: ProviderTask[]) => Promise.resolve(tasks.map((job) =>
    job.cached?.result ?? { id: job.id, output: recordProviderObservations(job.id, job.context, output) })));
  const request = { tasks: [task], cache, identity: "identity", context, run, validateExpectedRecords: matchesProviderObservations };
  await runCachedProviders(request);
  const [hit] = await runCachedProviders(request);
  expect(hit.cacheHit).toBeDefined();
  expect(hit.output).toMatchObject({ execution: [{ scope: { coverage: "unknown", paths: [] } }] });
  const stored = cache.put.mock.calls[0][2];
  stored.output.execution = [{ ...output.execution![0], scope: { kind: "repository", paths: [], coverage: "observed" } }];
  const [changed] = await runCachedProviders(request);
  expect(changed.cacheHit).toBeUndefined();
});

it("reuses observed static policy limits and rejects a failed or altered observation", async () => {
  const { task, cache, context } = fixture();
  task.id = "testing-static";
  task.context = { expectedRecordIds: ["tests"] };
  const scope = { kind: "paths", paths: ["tests/example.ts"], coverage: "unknown" };
  const policy = { executor: { provider: "monoatlas", integration: "native", rule: "testing-static-policy" },
    ruleId: "TEST-039", owner: "repository", status: "unknown", scope };
  const output = { diagnostics: [], capabilities: {}, unknown: [{ reason: "dynamic write target" }], records: [
    { ...policy, executor: { ...policy.executor, rule: "testing-system" }, ruleId: "TEST-001", status: "completed" }, policy,
  ] };
  const run = (tasks: ProviderTask[]) => Promise.resolve(tasks.map((job) =>
    job.cached?.result ?? { id: job.id, output: recordProviderObservations(job.id, job.context, output) }));
  const request = { tasks: [task], cache, identity: "identity", context, run, validateExpectedRecords: matchesProviderObservations };
  await runCachedProviders(request);
  const [hit] = await runCachedProviders(request);
  expect(hit.cacheHit).toBeDefined();
  expect(hit.output).toMatchObject(output);
  cache.put.mock.calls[0][2].output.records = [output.records[0]];
  Object.assign(policy, { error: { message: "incomplete" } });
  const [miss] = await runCachedProviders(request);
  expect(miss.cacheHit).toBeUndefined();
  expect(cache.put).toHaveBeenCalledOnce();
});

it("keeps an Oxlint project limitation only for an identified and observed package rule", async () => {
  const { task, cache, context } = fixture();
  task.context = { toolPart: "packages", ownerWorkspaceIds: ["library"], expectedRecordIds: ["lint"] };
  const owner = { kind: "package", workspaceId: "library" };
  const scope = { kind: "paths", paths: ["library/example.ts"], coverage: "unknown" };
  const limit = { owner, scope, status: "unknown", ruleApplicationId: "library:lint",
    executor: { provider: "oxlint", integration: "native", rule: "typescript/return-await" } };
  const output = toolOutput({ execution: [
    { owner, scope, status: "completed", executor: { provider: "eslint", integration: "command", rule: "eslint" } },
    { owner, scope, status: "completed", executor: { provider: "monoatlas", rule: "type-locality" } },
    limit,
  ] });
  const run = (tasks: ProviderTask[]) => Promise.resolve(tasks.map((job) =>
    job.cached?.result ?? { id: job.id, output: recordProviderObservations(job.id, job.context, output) }));
  const request = { tasks: [task], cache, context, run, validateExpectedRecords: matchesProviderObservations };
  await runCachedProviders({ ...request, identity: "first" });
  const [hit] = await runCachedProviders({ ...request, identity: "first" });
  expect(hit.cacheHit).toBeDefined();
  expect(hit.output).toMatchObject({ execution: expect.arrayContaining([limit]) });
  Reflect.deleteProperty(limit, "ruleApplicationId");
  await runCachedProviders({ ...request, identity: "second" });
  expect(cache.put).toHaveBeenCalledOnce();
});

it("does not certify a package batch missing an owner", () => {
  const output = toolOutput({ execution: [{ executor: { provider: "eslint", integration: "command", rule: "eslint" },
    owner: { kind: "package", workspaceId: "a" }, status: "completed", scope: { kind: "paths", paths: ["a.ts"], coverage: "observed" } }] });
  expect(recordProviderObservations("tools", { toolPart: "packages", expectedRecordIds: ["a", "b"],
    ownerWorkspaceIds: ["a", "b"] }, output)).not.toHaveProperty("observation");
});

it("reuses a scoped task across checkout changes until its own inputs change", async () => {
  const { cache, task, context, validateExpectedRecords } = fixture();
  const run = vi.fn((tasks: ProviderTask[]) => Promise.resolve(tasks.map(({ cached, id }) =>
    cached?.result ?? { id, output: toolOutput() })));
  const check = (identity: string, cacheInput: string) => runCachedProviders({
    tasks: [{ ...task, inputDigest: identity, cacheInput }], cache, identity, context, run, validateExpectedRecords,
  });
  expect((await check("checkout-a", "owner-a"))[0].cacheHit).toBeUndefined();
  expect((await check("checkout-b", "owner-a"))[0].cacheHit).toBeDefined();
  expect((await check("checkout-c", "owner-b"))[0].cacheHit).toBeUndefined();
});
