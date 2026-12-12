/*
 * @scenario-id monoatlas-fastify-route-inspection
 * @targets package:analyzer
 * @scenario Observes an undecided Fastify route without starting the application or changing its policy.
 * @flow Seed a server, change its source and inspect the same application at successive revisions.
 * @expect Static proposals are precise and stale fingerprints change on edits while authored requirements survive.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, expect, it } from "vitest";
import { parse, stringify } from "yaml";

import { seedWorkspace } from "#src/features/seed/composition/seed-workspace.js";
import { createServerSeedDesign } from "#src/features/seed/composition/server-seed.js";
import { inspectFastifyRoutes } from "#src/public/http.js";
import { readRepositoryConfiguration } from "@monoatlas/analyzer/architecture";

const temporary = [];
const routeFile = "server/src/app/plugins/route-probe.ts";
const configFile = ".monoatlas/config.yaml";
const response = { type: "object", properties: { id: { type: "string" } } };

function routeSource(errorSchema) {
  const responses = { 200: response, ...(errorSchema ? { 404: response } : {}) };
  return `import type { FastifyInstance } from "fastify";
export default async function register(app: FastifyInstance) {
  app.get("/probe/:id", { schema: { params: { type: "object" }, query: { type: "object" }, response: ${JSON.stringify(responses)} } }, async () => ({ id: "" }));
  app.get("/generic", { schema: { response: { "4xx": ${JSON.stringify(response)} } } }, async () => ({ id: "" }));
  app.all("/legacy", { schema: { response: { 404: ${JSON.stringify(response)} } } }, async () => ({ id: "" }));
  app.options("/probe/:id", { schema: { params: { type: "object" }, response: { 204: { type: "null" } } } }, async (_, reply) => reply.code(204).send());
  app.get("/binary", { schema: { response: { 200: { content: { "*/*": { schema: { type: "string", format: "binary" } } } } } } }, async () => "");
  if (process.env.ROUTE_BRANCH) app.get("/conditional", async () => ({ id: "" }));
}`;
}

afterEach(() => {
  for (const root of temporary.splice(0)) fs.rmSync(root, { force: true, recursive: true });
});

it("reports reviewed, new, implicit, and unresolved registrations without writing policy", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-http-inspect-"));
  temporary.push(root);
  seedWorkspace(root, { design: createServerSeedDesign({ applicationId: "api", root: "server", units: [] }) });
  const local = (file) => path.join(root, file);
  const originalConfig = parse(fs.readFileSync(local(configFile), "utf8"));
  const entry = readRepositoryConfiguration(originalConfig).applications.api.architecture.fastify.entry;
  const source = `import Fastify from "fastify";
import register from "../plugins/route-probe.js";
export function ${entry.export}() {
  const app = Fastify();
  app.register(register, { prefix: "/v1" });
  return app;
}`;
  fs.writeFileSync(local(`server/${entry.file}`), source);
  fs.writeFileSync(local(routeFile), routeSource(true));
  const inspected = inspectFastifyRoutes({ root, applicationId: "api" });
  const first = inspected.routes.find(({ method, url }) => method === "GET" && url === "/v1/probe/:id");
  expect(inspected.errors).toEqual([]);
  expect(first).toMatchObject({ status: "new", proposal: { file: "src/app/plugins/route-probe.ts", kind: "technical",
    method: "GET", url: "/v1/probe/:id", query: true, errors: [{ status: 404, contentType: "application/json" }],
  } });
  expect(inspected.routes.filter(({ url }) => url === "/v1/probe/:id").map(({ method }) => method)).toEqual(["GET", "OPTIONS"]);
  const noContent = inspected.routes.find(({ method }) => method === "OPTIONS").proposal;
  expect(noContent).toMatchObject({ success: [{ status: 204, contentType: null }] });
  const legacy = inspected.routes.filter(({ url }) => url === "/v1/legacy");
  expect(legacy).toEqual([expect.objectContaining({ method: "ALL", status: "new",
    proposal: expect.objectContaining({ errors: [{ status: 404, contentType: "application/json" }] }) })]);
  const fallback = inspected.routes.find(({ url }) => url === "/v1/binary");
  expect(fallback.proposal.success).toEqual([{ status: 200, contentType: "*/*" }]);
  expect(inspected.routes.find(({ url }) => url === "/v1/generic")).toMatchObject({ status: "unknown", proposal: null });
  expect(inspected.unknown).toContainEqual(expect.objectContaining({ reason: expect.stringContaining("dynamic conditional") }));
  expect(inspectFastifyRoutes({ root, applicationId: "api" }).fingerprint).toBe(inspected.fingerprint);

  originalConfig.applications.api.architecture.extensions.http.routes.push(first.proposal, noContent, legacy[0].proposal,
    { ...fallback.proposal, success: [{ status: 200, contentType: "image/png" }] });
  fs.writeFileSync(local(configFile), stringify(originalConfig));
  expect(inspectFastifyRoutes({ root, applicationId: "api" }).routes.find(({ url }) => url === first.url).status).toBe("unchanged");
  fs.writeFileSync(local(routeFile), routeSource(false));
  const bytes = fs.readFileSync(local(configFile));
  const updated = inspectFastifyRoutes({ root, applicationId: "api" });
  expect(updated.fingerprint).not.toBe(inspected.fingerprint);
  expect(updated.routes.find(({ url }) => url === fallback.url)).toMatchObject({ status: "unchanged", proposal: null });
  expect(updated.routes.find(({ url }) => url === first.url)).toMatchObject({ status: "changed", declaration: first.proposal,
    weakens: true, issues: [expect.stringContaining("declared response 404")], proposal: { errors: [] } });
  expect(fs.readFileSync(local(configFile))).toEqual(bytes);
});
