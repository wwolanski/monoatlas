import { expect, it, vi } from "vitest";

import type { ScheduledTask } from "#src/features/analysis/composition/provider-cache.types.js";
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
