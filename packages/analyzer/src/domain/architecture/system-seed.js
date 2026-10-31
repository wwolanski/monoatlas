const apiVersion = "repoatlas.system-seed-design/v1";
const systemIntegrationIds = ["auth", "cors", "rateLimit", "headers", "multipart", "openapi", "logger"];

function mapping(value, label, allowed, required = []) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new TypeError(`${label} must be a plain object.`);
  for (const key of Reflect.ownKeys(value)) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !allowed.includes(key) || !field.enumerable || !Object.hasOwn(field, "value")) {
      throw new TypeError(`Unknown or non-data ${label} field ${String(key)}.`);
    }
  }
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError(`${label} requires ${key}.`);
}

function normalize(input, complete) {
  const fields = ["http", "persistence", "integrations"];
  mapping(input, "system seed", complete ? ["apiVersion", ...fields] : fields, complete ? ["apiVersion", ...fields] : []);
  if (complete && input.apiVersion !== apiVersion) throw new TypeError(`Expected ${apiVersion}.`);
  const http = Object.hasOwn(input, "http") ? input.http : "proxy";
  const persistence = Object.hasOwn(input, "persistence") ? input.persistence : "memory";
  if (!["proxy", "cors"].includes(http)) throw new TypeError("system seed http must be proxy or cors.");
  if (!["memory", "postgres"].includes(persistence)) throw new TypeError("system seed persistence must be memory or postgres.");
  const selected = Object.hasOwn(input, "integrations") ? input.integrations : {};
  mapping(selected, "system seed integrations", systemIntegrationIds, complete ? systemIntegrationIds : []);
  const integrations = Object.fromEntries(systemIntegrationIds.map((id) => {
    const enabled = Object.hasOwn(selected, id) ? selected[id] : id === "cors" && http === "cors";
    if (typeof enabled !== "boolean") throw new TypeError(`system seed integrations.${id} must be boolean.`);
    return [id, enabled];
  }));
  if (http === "cors" && !integrations.cors) throw new TypeError("cors transport requires the explicit cors integration.");
  return { apiVersion, http, persistence, integrations };
}

/** Generator proposals only; configuration readers never call this normalizer. */
export function createSystemSeedDesign(options = {}) { return normalize(options, false); }
export function normalizeSystemSeedDesign(design) { return normalize(design, true); }
