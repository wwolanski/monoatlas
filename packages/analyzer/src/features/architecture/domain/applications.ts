import catalog from "#src/features/architecture/domain/application-catalog.json" with { type: "json" };
import { clientTestingCatalog, normalizeClientTesting } from "#src/features/architecture/domain/client-testing.js";
import type { Applications, ReferenceArchitecturePaths, ResolvedClientApplication } from "#src/features/architecture/domain/model.types.js";

export const applicationCatalog = catalog;
const reservedIds = new Set(["__proto__", "prototype", "constructor", "repository"]);
const applicationPathKeys = ["source", "features", "tests"] as const;
const inside = (parent: string, child: string) => parent === child || child.startsWith(`${parent}/`);

function mapping(value: unknown, field: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${field} must be a mapping.`);
}

/** One explicitly identified application today; keys remain stable when a directory is renamed. */
export function normalizeApplications(value: unknown): Applications {
  mapping(value, "applications");
  const entries = Object.entries(value);
  if (entries.length !== 1) throw new TypeError("MonoAtlas currently supports exactly one application. Declare one React client; multiple applications and backend runtimes are not supported yet.");
  return Object.fromEntries(entries.map(([id, entry]) => {
    if (!/^[a-z][a-z0-9-]*$/.test(id) || reservedIds.has(id)) throw new TypeError(`Invalid application identity "${id}". Use a stable lowercase name with optional digits and hyphens.`);
    mapping(entry, `applications.${id}`);
    for (const key of Object.keys(entry)) if (!["kind", "root", "testing"].includes(key)) throw new TypeError(`Unknown applications.${id}.${key}. Source, features and tests are derived from the application root.`);
    if (entry.kind !== "react-client" || !Object.hasOwn(catalog.kinds, entry.kind)) throw new TypeError(`applications.${id}.kind must be react-client.`);
    const root = entry.root;
    if (typeof root !== "string" || !root || /[\\:*?{}\u005B\u005D]/.test(root) ||
        root.split("/").some((part) => !part || part === "." || part === ".." || part.startsWith(".") || ["node_modules", "dist", "coverage"].includes(part))) {
      throw new TypeError(`applications.${id}.root must be a normalized repository-relative application directory, such as client or apps/storefront. The repository root is not an application boundary.`);
    }
    return [id, { kind: entry.kind, root, ...(entry.testing === undefined ? {} : { testing: entry.testing === null ? null : normalizeClientTesting(entry.testing, `applications.${id}.testing`) }) }];
  }));
}

export function resolveClientApplication(applications: unknown): ResolvedClientApplication {
  const [[id, application]] = Object.entries(normalizeApplications(applications));
  const paths = Object.fromEntries(Object.entries(catalog.kinds[application.kind].directories)
    .map(([key, directory]) => [key, `${application.root}/${directory}`])) as ResolvedClientApplication["paths"];
  return { id, ...application, paths };
}

/** Authored paths only contain repository scopes. Derived paths are accepted only by internal adapters. */
export function resolveApplicationPaths(
  applications: unknown, paths: ReferenceArchitecturePaths = {}, { allowResolved = false } = {},
): { source: string; features: string; tests: string; packages?: string | null; } {
  const client = resolveClientApplication(applications);
  for (const key of applicationPathKeys) {
    if (!Object.hasOwn(paths, key)) continue;
    if (!allowResolved || paths[key] !== client.paths[key]) {
      throw new TypeError(`paths.${key} is derived from applications.${client.id}.root (${client.paths[key]}). Remove the independent path and configure the owning application instead.`);
    }
  }
  if (paths.packages && (inside(client.root, paths.packages) || inside(paths.packages, client.root))) {
    throw new TypeError("paths.packages must not overlap the application boundary. Keep shared packages separate from the client application.");
  }
  return { ...paths, ...client.paths };
}

export const applicationsConfigSchema = {
  type: "object", minProperties: 1, maxProperties: 1,
  propertyNames: { pattern: "^[a-z][a-z0-9-]*$", not: { enum: [...reservedIds] } },
  additionalProperties: {
    type: "object", additionalProperties: false, required: ["kind", "root", "testing"],
    properties: {
      kind: { enum: Object.keys(catalog.kinds) },
      root: { type: "string", minLength: 1, description: "Application directory; src, src/features and tests are derived from it." },
      testing: { type: ["object", "null"], additionalProperties: false, required: Object.keys(clientTestingCatalog.options),
        properties: Object.fromEntries(Object.entries(clientTestingCatalog.options).map(([key, choices]) =>
          [key, { enum: choices, default: clientTestingCatalog.defaults[key as keyof typeof clientTestingCatalog.defaults] }])) },
    },
  },
};
