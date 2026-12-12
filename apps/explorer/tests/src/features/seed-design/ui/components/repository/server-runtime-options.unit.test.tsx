import { Theme } from "@radix-ui/themes";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { createServerHttp, createServerSchedule, createServerWorkers, getRepositoryModelReference, inspectRepositoryModelPath, type RepositoryModelConfig, type ServerArchitectureConfig } from "@monoatlas/analyzer/architecture";
import { createSeedDesignStore } from "@explorer/features/seed-design/application/state/store/seed-design-store.js";
import { addRepositoryApplication, repositoryNavigation, updateRepositoryUnits } from "@explorer/features/seed-design/domain/repository-draft.js";
import { ServerRuntimeDetails, ServerRuntimeOptions } from "@explorer/features/seed-design/ui/components/repository/server-runtime-options.js";

describe("server runtime options", () => {
  it("enables the runtime mechanisms independently and projects their entry files", () => {
    let config = updateRepositoryUnits(addRepositoryApplication(createSeedDesignStore().getState().repository.config, "api", "node-server"), "api", ["orders", "inventory"]);
    const application = () => getRepositoryModelReference(config).applications.find(({ id }) => id === "api")!;
    const onEdit = (update: (current: RepositoryModelConfig) => RepositoryModelConfig) => {
      config = update(config);
      return null;
    };
    const overview = () => <ServerRuntimeOptions application={application()} onEdit={onEdit} target={null} onOpen={vi.fn()} onClose={vi.fn()} />;
    const view = render(overview(), { wrapper: Theme });

    fireEvent.click(screen.getByRole("switch", { name: "HTTP (Fastify)" }));
    expect(config.applications.api.architecture).toMatchObject({ fastify: { modules: {} } });
    expect(config.applications.api.architecture).not.toHaveProperty("schedule");
    expect(config.applications.api.architecture).not.toHaveProperty("workers");
    view.rerender(overview());
    fireEvent.click(screen.getByRole("switch", { name: "Schedule" }));
    view.rerender(overview());
    fireEvent.click(screen.getByRole("switch", { name: "Workers" }));

    expect(repositoryNavigation(getRepositoryModelReference(config))).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "apps/api/src/app/assembly/schedule-jobs.ts", kind: "file" }),
      expect.objectContaining({ path: "apps/api/src/app/assembly/start-workers.ts", kind: "file" }),
    ]));
  });

  it("removes schedule and worker declarations owned by a deleted module", () => {
    let config = updateRepositoryUnits(addRepositoryApplication(createSeedDesignStore().getState().repository.config, "api", "node-server"), "api", ["orders", "inventory"]);
    const app = config.applications.api;
    if (app.architecture?.profile !== "module-layered") throw new Error("Expected a server architecture.");
    const architecture: ServerArchitectureConfig = {
      ...app.architecture,
      schedule: { ...createServerSchedule(app.architecture), jobs: [
        { id: "refresh-stock", handler: { module: "inventory", export: "refreshStock" }, schedule: { everyMs: 30000 } },
      ] },
      workers: { ...createServerWorkers(app.architecture), queues: ["stock-updates"], consumers: [
        { id: "update-stock", queue: "stock-updates", handler: { module: "inventory", export: "updateStock" } },
      ] },
    };
    config = { ...config, applications: { ...config.applications, api: { ...app, architecture } } };

    config = updateRepositoryUnits(config, "api", ["orders"]);

    expect(config.applications.api.architecture).toMatchObject({ schedule: { jobs: [] }, workers: { consumers: [] } });
  });

  it("loads the configured custom worker adapter into the editor", () => {
    let config = updateRepositoryUnits(addRepositoryApplication(createSeedDesignStore().getState().repository.config, "api", "node-server"), "api", ["orders"]);
    const app = config.applications.api;
    if (app.architecture?.profile !== "module-layered") throw new Error("Expected a server architecture.");
    const architecture: ServerArchitectureConfig = {
      ...app.architecture,
      workers: { ...createServerWorkers(app.architecture), adapter: {
        kind: "custom", file: "src/app/plugins/redis-queue.ts", export: "redisQueueAdapter",
      } },
    };
    config = { ...config, applications: { ...config.applications, api: { ...app, architecture } } };
    const application = getRepositoryModelReference(config).applications.find(({ id }) => id === "api")!;
    const onEdit = vi.fn(() => null);
    render(<ServerRuntimeDetails application={application} onEdit={onEdit} target={{ kind: "workers", trigger: document.createElement("button") }} onClose={vi.fn()} />, { wrapper: Theme });

    fireEvent.click(screen.getByRole("button", { name: "Edit adapter" }));
    expect(screen.getByRole("textbox", { name: "Adapter file" })).toHaveValue("src/app/plugins/redis-queue.ts");
    expect(screen.getByRole("textbox", { name: "Adapter export" })).toHaveValue("redisQueueAdapter");
  });

  it("keeps HTTP enabled and explains when request logging requires it", () => {
    let config = addRepositoryApplication(createSeedDesignStore().getState().repository.config, "api", "node-server");
    const app = config.applications.api;
    if (app.architecture?.profile !== "module-layered") throw new Error("Expected a server architecture.");
    config = { ...config, applications: { ...config.applications, api: { ...app, architecture: {
      ...app.architecture, fastify: createServerHttp(app.architecture), logging: { requests: true, redact: [] },
    } } } };
    const inspection = inspectRepositoryModelPath(config, "apps/api");
    if (inspection.options?.apiVersion !== "monoatlas.server-architecture-options/v1") throw new Error("Expected server options.");
    const application = getRepositoryModelReference(config).applications.find(({ id }) => id === "api")!;
    const onEdit = (update: (current: RepositoryModelConfig) => RepositoryModelConfig) => {
      config = update(config);
      return null;
    };
    render(<ServerRuntimeOptions application={application} onEdit={onEdit} options={inspection.options} target={null} onOpen={vi.fn()} onClose={vi.fn()} />,
      { wrapper: Theme });

    fireEvent.click(screen.getByRole("switch", { name: "HTTP (Fastify)" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Request logging uses this application's HTTP runtime.");
    expect(config.applications.api.architecture?.profile === "module-layered" && config.applications.api.architecture.fastify).toBeTruthy();
  });

});
