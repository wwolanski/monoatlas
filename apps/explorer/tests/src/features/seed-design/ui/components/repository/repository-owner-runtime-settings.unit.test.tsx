import { Theme } from "@radix-ui/themes";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { authorRepositoryConfiguration, createServerHttp, getDisabledHttpRuntimeOptions, getHttpRuntimeOptionsDefinition, getRepositoryModelReference, inspectRepositoryModelPath, type RepositoryModelConfig } from "@monoatlas/analyzer/architecture";
import { createSeedDesignStore } from "@explorer/features/seed-design/application/state/store/seed-design-store.js";
import { addRepositoryApplication, updateRepositoryUnits } from "@explorer/features/seed-design/domain/repository-draft.js";
import { RepositoryOwnerEditor } from "@explorer/features/seed-design/ui/components/repository/repository-owner-editor.js";
import { RequestLogging } from "@explorer/features/seed-design/ui/components/repository/request-logging.js";
import { RepositoryUnitsEditor } from "@explorer/features/seed-design/ui/components/repository/repository-units-editor.js";

function withHttp(config: RepositoryModelConfig): RepositoryModelConfig {
  const api = config.applications.api;
  const architecture = api.architecture;
  if (architecture?.profile !== "module-layered") throw new Error("Expected an API server");
  const fastify = createServerHttp(architecture, { ...getDisabledHttpRuntimeOptions(), cors: getHttpRuntimeOptionsDefinition().options.cors.suggested });
  return { ...config, applications: { ...config.applications, api: { ...api, architecture: { ...architecture, fastify } } } };
}

describe("repository owner runtime settings", () => {
  it("saves server request logging and explicit redaction paths", () => {
    let config = updateRepositoryUnits(addRepositoryApplication(createSeedDesignStore().getState().repository.config, "api", "node-server"), "api", ["notes"]);
    config = withHttp(config);
    const application = () => getRepositoryModelReference(config).applications.find(({ id }) => id === "api")!;
    const onEdit = (update: (current: RepositoryModelConfig) => RepositoryModelConfig): string | null => {
      config = update(config);
      return null;
    };
    const form = () => <RequestLogging application={application()} onEdit={onEdit} />;
    const view = render(form(), { wrapper: Theme });
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "Log HTTP requests" }));
    view.rerender(form());
    expect(screen.getByRole("checkbox", { name: "Hide Cookies" })).toBeChecked();
    fireEvent.click(screen.getByText("Other fields to hide"));
    fireEvent.click(screen.getByRole("button", { name: "Add field path" }));
    fireEvent.change(screen.getByPlaceholderText("req.body.password"), { target: { value: "req.body.password" } });
    fireEvent.click(screen.getByRole("button", { name: "Save fields" }));
    view.rerender(form());
    fireEvent.click(screen.getByRole("switch", { name: "Log HTTP requests" }));
    view.rerender(form());
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(config.applications.api.architecture).toMatchObject({ logging: {
      requests: false, redact: ["req.headers.authorization", "req.headers.cookie", "req.body.password"],
    } });
  });

  it("edits storage per server module and leaves unrelated storage undeclared", () => {
    let config = updateRepositoryUnits(addRepositoryApplication(createSeedDesignStore().getState().repository.config, "api", "node-server"), "api", ["notes", "orders"]);
    const application = () => getRepositoryModelReference(config).applications.find(({ id }) => id === "api")!;
    const onEdit = (update: (current: RepositoryModelConfig) => RepositoryModelConfig): string | null => {
      config = update(config);
      return null;
    };
    render(<RepositoryUnitsEditor application={application()} config={config} unitId="notes" onEdit={onEdit} onSelect={vi.fn()} />, { wrapper: Theme });

    fireEvent.change(screen.getByRole("combobox", { name: "notes storage adapter" }), { target: { value: "postgres" } });

    expect(config.applications.api.architecture).toMatchObject({ modules: { notes: { storage: "postgres" } } });
    expect(config.applications.api.architecture?.profile === "module-layered" && config.applications.api.architecture.modules.orders.storage).toBeUndefined();
    const authored = authorRepositoryConfiguration(config).applications.api;
    expect(authored).not.toHaveProperty("units");
    expect(authored).toMatchObject({ architecture: { modules: { notes: { decisions: { storage: "postgres" } } } } });
  });

  it("saves a client transport mode and selected API owner", () => {
    let config = addRepositoryApplication(createSeedDesignStore().getState().repository.config, "api", "node-server");
    config = withHttp(config);
    const application = () => getRepositoryModelReference(config).applications.find(({ id }) => id === "client")!;
    const onEdit = (update: (current: RepositoryModelConfig) => RepositoryModelConfig): string | null => {
      config = update(config);
      return null;
    };
    const inspection = inspectRepositoryModelPath(config, "apps/client");
    render(<RepositoryOwnerEditor config={config} application={application()} owner={{ kind: "react-client", id: "client", root: "apps/client" }}
      inspection={inspection} onSelect={vi.fn()} onEdit={onEdit} />,
    { wrapper: Theme });

    fireEvent.change(screen.getByRole("combobox", { name: "API application" }), { target: { value: "api" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Connection mode" }), { target: { value: "cors" } });
    fireEvent.click(screen.getByRole("button", { name: "Save transport" }));

    expect(config.applications.client.transport).toEqual({ api: "api", mode: "cors" });
  });
});
