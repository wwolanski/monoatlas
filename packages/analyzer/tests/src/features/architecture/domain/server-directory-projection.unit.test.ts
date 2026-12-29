import { describe, expect, it } from "vitest";

import { projectServerDirectories } from "#src/features/architecture/domain/server-directory-projection.js";
import { createServerHttp } from "#src/features/architecture/domain/server-runtime-config.js";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

describe("server directory projection", () => {
  it("projects declared custom route directories without requiring a runtime template", () => {
    const config = repositoryModelConfig({ apps: [], servers: [{ id: "api", workspaceId: "api", root: "server", units: ["orders"] }], packages: [], unmanaged: [] });
    const architecture = config.applications.api.architecture;
    const route = { file: "src/app/plugins/custom/ready.ts", kind: "technical" as const, method: "GET" as const, url: "/ready", body: false, query: false, success: [], errors: [] };
    const fastify = { ...createServerHttp(architecture), routes: [route] };
    Object.assign(architecture, { fastify });
    const before = structuredClone(config);
    const projection = projectServerDirectories(config, "api");
    expect(projection.directories).toEqual(expect.arrayContaining(["server/src/app/plugins/custom", "server/src/modules/orders/domain", "server/src/modules/orders/application/ports"]));
    expect(projection.architecture.fastify?.routes).toEqual(fastify.routes);
    expect(config).toEqual(before);
    expect(() => projectServerDirectories(config, "missing")).toThrow("not declared");
  });
});
