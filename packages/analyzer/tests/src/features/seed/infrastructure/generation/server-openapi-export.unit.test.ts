/*
 * @scenario-id monoatlas-server-seed-openapi-export
 * @targets package:analyzer
 * @scenario HTTP-enabled standalone server seeds generate an artifact-only OpenAPI exporter.
 * @flow Generate explicit and autoload Fastify seeds → inspect generated manifests, factory registration, exporter and no-HTTP variant.
 * @expect Swagger is registered before routes, synthetic HEAD is omitted from the document, output goes to dist/openapi.json, and HTTP-disabled seeds have no Swagger footprint.
 */

import { describe, expect, it } from "vitest";

import { objectAt, parseFixtureJson } from "#tests/support/fixture-json.js";
import { seedConfiguration } from "#tests/support/seed-json.js";
import { createServerSeedDesign, createServerSeedProject } from "@monoatlas/analyzer/architecture";

function filesFor(options: Parameters<typeof createServerSeedDesign>[0] = {}) {
  return new Map(createServerSeedProject(createServerSeedDesign({ applicationId: "api", units: [], ...options })).entries
    .filter(({ kind }) => kind === "file")
    .map(({ path, content }) => [path, content!]));
}

describe("standalone server seed OpenAPI artifact", () => {
  it.each(["explicit", "autoload"] as const)("exports the registered %s routes without exposing a documentation endpoint", (registration) => {
    const files = filesFor({ registration, exposeHeadRoutes: false });
    const manifest = parseFixtureJson(files.get("server/package.json")!);
    const rootManifest = parseFixtureJson(files.get("package.json")!);
    const externalPackages = objectAt(seedConfiguration([...files].map(([path, content]) => ({ path, content }))), "externalPackages");
    const app = files.get("server/src/app/assembly/build-app.ts")!;
    const assembly = files.get("server/src/app/assembly/index.ts")!;
    const exporter = files.get("server/src/scripts/export-openapi.ts")!;

    expect(objectAt(manifest, "dependencies")["@fastify/swagger"]).toBe("9.9.2");
    expect(externalPackages["@fastify/swagger"]).toEqual({ version: "9.9.2",
      entries: { ".": { capabilities: ["node"], kind: "runtime" } } });
    expect(objectAt(manifest, "scripts")["openapi:export"]).toBe("node dist/src/scripts/export-openapi.js");
    expect(objectAt(manifest, "scripts").postbuild).toBe("npm run openapi:export");
    expect(objectAt(rootManifest, "scripts")["openapi:export"]).toContain("npm run build --workspace @monoatlas/api");
    expect(app.indexOf("fastifySwagger") < app.indexOf("app.register(registerApplication)")).toBe(true);
    expect(app).toContain('exposeHeadRoutes: false');
    expect(app).not.toContain('app.get("/openapi.json"');
    expect(assembly).toContain(registration === "autoload" ? "@fastify/autoload" : "registerApplication");
    expect(exporter).toContain('resolve(process.cwd(), "dist/openapi.json")');
    expect(exporter).toContain("await app.ready()");
    expect(exporter).toContain("app.swagger()");
    expect(exporter).toContain("await app.close()");
    expect(exporter).not.toContain(".listen(");
    expect(exporter).not.toContain('app.get("/openapi.json"');
    expect(files.get(".monoatlas/knip.json")).toContain("src/scripts/export-openapi.ts");
  });

  it("keeps Swagger, exporter files and commands out of HTTP-disabled seeds", () => {
    const files = filesFor({ http: false });
    const manifest = parseFixtureJson(files.get("server/package.json")!);
    const rootManifest = parseFixtureJson(files.get("package.json")!);
    const externalPackages = objectAt(seedConfiguration([...files].map(([path, content]) => ({ path, content }))), "externalPackages");

    expect(objectAt(manifest, "dependencies")["@fastify/swagger"]).toBeUndefined();
    expect(objectAt(manifest, "scripts")["openapi:export"]).toBeUndefined();
    expect(objectAt(rootManifest, "scripts")["openapi:export"]).toBeUndefined();
    expect(externalPackages["@fastify/swagger"]).toBeUndefined();
    expect([...files.keys()].some((file) => file.endsWith("src/scripts/export-openapi.ts"))).toBe(false);
    expect([...files.values()].some((contents) => contents.includes("@fastify/swagger"))).toBe(false);
  });
});
