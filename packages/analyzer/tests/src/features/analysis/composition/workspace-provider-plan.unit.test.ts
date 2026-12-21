import { describe, expect, it } from "vitest";

import type { ProviderContext, WorkspaceInventory, WorkspaceTask } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { partitionProviders } from "#src/features/analysis/composition/workspace-provider-plan.js";
import { resolveWorkspaceAnalysisScope } from "#src/features/analysis/domain/analysis-scope.js";
import { resolveRepositoryModel } from "#src/features/architecture/index.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

describe("provider partition and collection", () => {
  it("restores logical positions and keeps successful owner results alongside failures", () => {
    const declaration = repositoryModelConfig({
      apps: ["app-a", "app-b"].map((id) => ({ id, workspaceId: id, root: `apps/${id}`, units: [] })),
      packages: ["pkg-a", "pkg-b"].map((id) => ({ id, workspaceId: id, root: `packages/${id}`, name: `@fixture/${id}`, capabilities: ["node"] })),
      servers: [], unmanaged: [],
    });
    const model = resolveRepositoryModel(declaration);
    const inventory: WorkspaceInventory = { nodes: [], excluded: [], issues: [],
      files: ["app-a", "app-b", "pkg-a", "pkg-b"].map((workspaceId) => ({ path: `${workspaceId}/file.ts`, workspaceId })) };
    const graph = { nodes: [], edges: [], errors: [], prerequisites: [], unknown: [] };
    const context: ProviderContext = {
      root: "/fixture", command: "check", eslintArgs: ["--checks-only"], projects: [],
      config: { ...declaration, model }, inventory, graph,
      analysisScope: resolveWorkspaceAnalysisScope({ inventory, graph, model }),
    };
    const tasks: WorkspaceTask[] = ["testing-static", "tools", "clients", "servers", "system"].map((id) => ({ id, context }));
    const { queue, collect } = partitionProviders(tasks, { concurrency: 4, memoryBudgetMb: 4096 });
    const diagnostic = (label: string) => createDiagnostic({ ruleId: "QUALITY-001", capability: "quality",
      provider: { id: "fixture" }, message: label, location: { file: "fixture.ts" } });
    const ok = (label: string) => ({ diagnostics: [diagnostic(label)], errors: [], execution: [], limitations: [], performance: { stages: [] } });
    const replies = queue.map((task) => {
      const owner = task.context.ownerWorkspaceIds?.[0];
      if (task.id === "clients" && owner === "app-b" && task.context.clientPart === "lint") {
        return { id: task.id, error: { code: "fixture", message: "failed" } };
      }
      if (task.id === "tools" && task.context.toolPart === "packages" && owner === "pkg-b") {
        return { id: task.id, error: { code: "fixture", message: "failed" } };
      }
      return { id: task.id, output: ok(`${task.id}:${task.context.clientPart ?? task.context.toolPart ?? ""}:${owner ?? ""}`) };
    });
    const results = collect(replies);
    expect(results.map(({ id }) => id)).toEqual(["testing-static", "tools", "tools-packages", "clients", "clients", "servers", "system"]);
    expect(results[1].output).toEqual(expect.objectContaining({ diagnostics: expect.arrayContaining([diagnostic("tools:packages:pkg-a")]) }));
    expect(results[2].error?.message).toContain("pkg-b");
    expect(results[3].output).toEqual(expect.objectContaining({ diagnostics: expect.arrayContaining([diagnostic("clients:native:app-a")]) }));
    expect(results[4].error?.message).toContain("app-b");
  });
});
