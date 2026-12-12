import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { createServerHttp, createServerSchedule, createServerWorkers, getRepositoryModelReference, inspectRepositoryModelPath } from "@monoatlas/analyzer/architecture";
import type { RepositoryModelConfig } from "@monoatlas/analyzer/architecture";
import { RepositoryDecisions } from "@explorer/features/architecture-explorer/ui/components/inspector/repository-decisions.js";
import { repositoryModelConfig } from "../../../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

describe("repository application architecture decisions", () => {
  it("shows server mechanisms at application scope and links their configured entry points", () => {
    const baseConfig = repositoryModelConfig({
      apps: [], servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }],
      packages: [], unmanaged: [],
    }) as RepositoryModelConfig;
    const api = baseConfig.applications.api;
    if (api.profile.id !== "node-server" || api.architecture?.profile !== "module-layered") {
      throw new Error("Expected a module-layered server application.");
    }
    const architecture = api.architecture;
    const config: RepositoryModelConfig = { ...baseConfig, applications: { ...baseConfig.applications, api: {
      ...api, architecture: {
      ...architecture,
      fastify: createServerHttp(architecture),
      schedule: createServerSchedule(architecture),
      workers: { ...createServerWorkers(architecture), adapter: {
        kind: "custom", file: "src/app/plugins/redis-queue.ts", export: "redisQueueAdapter",
      } },
      },
    } } };
    const reference = getRepositoryModelReference(config);
    const app = reference.applications.find(({ id }) => id === "api");
    const inspection = inspectRepositoryModelPath(config, "services/api");
    const onSelect = vi.fn();
    if (!app) throw new Error("Expected the API application.");

    render(<RepositoryDecisions inspection={inspection} app={app} config={config} onSelect={onSelect} />);

    expect(screen.getAllByText("Application · services/api")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "HTTP factory · src/app/assembly/build-app.ts" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Schedule startup · src/app/bootstrap/main.ts" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Schedule entry · src/app/assembly/schedule-jobs.ts" }));
    fireEvent.click(screen.getByRole("button", { name: "Worker startup · src/app/bootstrap/main.ts" }));
    fireEvent.click(screen.getByRole("button", { name: "Worker entry · src/app/assembly/start-workers.ts" }));
    fireEvent.click(screen.getByRole("button", { name: "Worker adapter · src/app/plugins/redis-queue.ts" }));

    expect(onSelect.mock.calls).toEqual([
      ["services/api/src/app/assembly/build-app.ts"],
      ["services/api/src/app/bootstrap/main.ts"],
      ["services/api/src/app/assembly/schedule-jobs.ts"],
      ["services/api/src/app/bootstrap/main.ts"],
      ["services/api/src/app/assembly/start-workers.ts"],
      ["services/api/src/app/plugins/redis-queue.ts"],
    ]);
  });
});
