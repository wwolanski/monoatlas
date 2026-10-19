import { normalizeDecisionArchitecture } from "#src/architecture/decisions.js";
import { composeReferenceArchitecture } from "#src/architecture/compose-reference.js";

// Browser-safe contract shared by the reference explorer, seed and checks.
const LAYERS = Object.freeze({
  domain: "domain", application: "application", infrastructure: "infrastructure",
  ui: "ui", composition: "composition",
});

function mapping(value, field) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${field} must be a mapping`);
  }
}

function relativeName(value, field) {
  if (typeof value !== "string" || !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(value)) {
    throw new TypeError(`${field} must be a single directory name (letters, digits, hyphens or underscores)`);
  }
  return value;
}

export function normalizeArchitecture(value) {
  if (value === undefined || value === null) return null;
  mapping(value, "architecture");
  const legacyChoices = ["apiStyle", "uiStyle", "httpClient"].some((key) => Object.hasOwn(value, key));
  if (value.version === 2 || (value.version === undefined && !legacyChoices)) {
    const { layers } = normalizeArchitecture({ version: 1, layers: value.layers });
    return normalizeDecisionArchitecture({ ...value, version: 2 }, layers);
  }
  const keys = new Set(["profile", "version", "layers", "apiStyle", "uiStyle", "httpClient"]);
  for (const key of Object.keys(value)) {
    if (!keys.has(key)) throw new TypeError(`architecture has unknown key "${key}"`);
  }
  const profile = value.profile ?? "feature-layered";
  const version = value.version ?? 1;
  if (profile !== "feature-layered") throw new TypeError('architecture.profile must be "feature-layered"');
  if (version !== 1) throw new TypeError("architecture.version must be 1 or 2");
  const result = { profile, version, apiStyle: "read-write", uiStyle: "split", httpClient: "shared", ...value };
  for (const [key, choices] of Object.entries({
    apiStyle: ["flat", "read-write", "dto"], uiStyle: ["flat", "split"], httpClient: ["shared", "feature"],
  })) {
    if (!choices.includes(result[key])) throw new TypeError(`architecture.${key} must be one of: ${choices.join(", ")}`);
  }
  if (value.layers !== undefined) mapping(value.layers, "architecture.layers");
  const layers = { ...LAYERS, ...value.layers };
  for (const [role, name] of Object.entries(layers)) {
    if (!Object.hasOwn(LAYERS, role)) throw new TypeError(`architecture.layers has unknown role "${role}"`);
    relativeName(name, `architecture.layers.${role}`);
    if (["index", "tests", "__tests__"].includes(name)) throw new TypeError(`architecture.layers.${role} uses a reserved name`);
  }
  if (new Set(Object.values(layers)).size !== Object.keys(layers).length) {
    throw new TypeError("architecture.layers must use distinct directory names");
  }
  return { ...result, layers };
}

function safePath(value, field) {
  if (typeof value !== "string" || !value || value.startsWith("/") || /[\\:*?{}\u005B\u005D]/.test(value) ||
      value.split("/").some((part) => !part || part === ".." || part === ".")) {
    throw new TypeError(`${field} must be a normalized repository-relative directory`);
  }
  return value;
}

export function createReferenceArchitecture({ architecture = {}, paths = {}, featureName = "example" } = {}) {
  const options = normalizeArchitecture(architecture ?? {});
  relativeName(featureName, "featureName");
  if (paths.features === null) throw new TypeError("feature-layered requires paths.features");
  const source = safePath(paths.source ?? "src", "paths.source");
  const features = safePath(paths.features ?? `${source}/features`, "paths.features");
  // A closed source root needs an unambiguous, immediate feature scope.
  if (!features.startsWith(`${source}/`) || features.slice(source.length + 1).includes("/") ||
      ["app", "shared", "assets"].includes(features.slice(source.length + 1))) {
    throw new TypeError("feature-layered requires paths.features to be a distinct immediate child of paths.source");
  }
  const packages = paths.packages === null ? null : safePath(paths.packages ?? "packages", "paths.packages");
  const tests = paths.tests === null ? null : safePath(paths.tests ?? "tests", "paths.tests");
  for (const [name, value] of [["packages", packages], ["tests", tests]]) {
    if (value && (value === source || value.startsWith(`${source}/`) || source.startsWith(`${value}/`))) {
      throw new TypeError(`feature-layered requires paths.${name} outside paths.source`);
    }
  }
  if (packages && tests && (packages === tests || packages.startsWith(`${tests}/`) || tests.startsWith(`${packages}/`))) {
    throw new TypeError("paths.packages and paths.tests must not overlap");
  }
  if (options.version === 2) return composeReferenceArchitecture({ architecture: options, source, features, packages, tests, featureName });
  const nodes = [];
  function dir(path, role, description, { open = true, allowFiles = open, required = false, rules = [], coverage = "enforced" } = {}) {
    nodes.push({ path, kind: "directory", role, description, open, allowFiles, required, rules: ["STRUCTURE-002", ...rules], coverage });
  }
  function file(path, role, description, rules, required = true) {
    nodes.push({ path, kind: "file", role, description, open: false, required, rules, coverage: "enforced" });
  }
  dir(source, "source", "Frontend production code. Every top-level directory has an explicit architectural role.", { open: false, required: true });
  dir(`${source}/app`, "composition", "Application bootstrap, routes and dependency wiring. Features must not import app.", { open: false, allowFiles: true, required: true, rules: ["ARCH-026"] });
  file(`${source}/app/main.ts`, "entrypoint", "Starter application entry. Compose features through their public APIs; configure the build tool to start here. Existing applications can keep their own entry in app.", ["ARCH-007"], false);
  dir(`${source}/app/routes`, "composition", "Route composition and navigation.");
  dir(`${source}/app/providers`, "composition", "Application-wide providers and dependency assembly.");
  dir(`${source}/app/state`, "state", "Application-owned client state with app lifetime. Pass contracts or values to features; do not import app stores from features.", { rules: ["ARCH-026"], coverage: "guidance" });
  dir(`${source}/assets`, "assets", "Static assets; colocate feature-specific assets within their owning layer.");
  dir(`${source}/shared`, "shared", "Reusable, feature-independent code. No dependency on features or app.", { open: false, required: true, rules: ["ARCH-024", "ARCH-025"] });
  dir(`${source}/shared/domain`, "domain", "Pure shared domain concepts; no UI, state libraries or transport.", { rules: ["ARCH-026"] });
  dir(`${source}/shared/ui`, "ui", "Reusable presentation components. Component-local state stays beside the component.", { rules: ["ARCH-024", "ARCH-025"] });
  dir(`${source}/shared/lib`, "shared", "Framework-independent utility functions. Keep business-specific logic in its feature.", { coverage: "guidance" });
  if (options.httpClient === "shared") dir(`${source}/shared/http`, "infrastructure", "Generic HTTP transport only. Feature endpoints, DTO mapping and query cache belong to feature infrastructure.", { rules: ["ARCH-026"] });
  dir(features, "features", "Independent business capabilities; repeat the feature template for each capability.", { open: false, required: true });
  const feature = `${features}/${featureName}`;
  dir(feature, "feature", "A feature owns its public API and private layers. Add only the layers needed by real behavior.", { open: false });
  file(`${feature}/index.ts`, "public-api", "Explicit named exports for actual external consumers. Keep infrastructure private; internal code imports owned files directly.", ["STRUCTURE-002", "ARCH-007", "ARCH-008", "ARCH-014", "ARCH-017", "ARCH-018", "ARCH-020"]);
  const layer = (role) => `${feature}/${options.layers[role]}`;
  dir(layer("domain"), "domain", "Pure business rules and domain values. No application, UI, infrastructure, composition or framework dependencies.", { rules: ["ARCH-001", "ARCH-002", "ARCH-003", "ARCH-012", "ARCH-013", "ARCH-015", "ARCH-016", "ARCH-026"] });
  dir(layer("application"), "application", "Use cases and ports orchestrate business behavior without concrete transport or UI.", { open: false, rules: ["ARCH-004", "ARCH-005", "ARCH-015", "ARCH-026"] });
  dir(`${layer("application")}/use-cases`, "application", "Feature operations and orchestration.");
  dir(`${layer("application")}/ports`, "application", "Contracts implemented by infrastructure and injected by composition.");
  dir(`${layer("application")}/state`, "state", "Feature-owned client state and transitions. Component-only state stays in UI; remote cache belongs to infrastructure.", { coverage: "guidance" });
  dir(layer("infrastructure"), "infrastructure", "Private adapters implementing application ports. Wire implementations in composition.", { open: false, rules: ["ARCH-008", "ARCH-009", "ARCH-010", "ARCH-015"] });
  const api = `${layer("infrastructure")}/api`;
  dir(api, "infrastructure", "Feature endpoints and server-state cache. Do not mirror server state into a second client store.", { open: options.apiStyle === "flat", coverage: "guidance" });
  if (options.apiStyle === "read-write") {
    dir(`${api}/read`, "infrastructure", "Queries, read adapters and remote cache integration.");
    dir(`${api}/write`, "infrastructure", "Commands, mutations and cache invalidation.");
  }
  if (options.apiStyle === "dto") {
    dir(`${api}/requests`, "infrastructure", "Endpoint requests and responses.");
    dir(`${api}/dto`, "infrastructure", "External transport types. Use descriptive *.types.ts names when types are shared across files.", { rules: ["TYPE-001", "TYPE-002"] });
    dir(`${api}/mappers`, "infrastructure", "Translate transport shapes into owned domain values.");
  }
  dir(`${layer("infrastructure")}/storage`, "infrastructure", "Persistence adapters such as browser storage.");
  if (options.httpClient === "feature") dir(`${layer("infrastructure")}/http`, "infrastructure", "Feature-local HTTP transport, kept private behind application ports.");
  dir(layer("ui"), "ui", "Presentation and interaction. Consume application behavior; no direct infrastructure dependency.", { open: options.uiStyle === "flat", rules: ["ARCH-006", "ARCH-015", "ARCH-026"] });
  if (options.uiStyle === "split") {
    dir(`${layer("ui")}/components`, "ui", "Components with their local state, styles and colocated tests. Split component logic only when it helps.", { coverage: "guidance" });
    dir(`${layer("ui")}/logic`, "ui", "UI controllers, view models and hooks. These remain UI code, not domain logic.", { coverage: "guidance" });
  }
  dir(layer("composition"), "composition", "Feature wiring assembles ports, adapters and presentation; expose only an intentional facade.", { rules: ["ARCH-015"] });
  if (packages) {
    dir(packages, "packages", "Reusable packages: each package declares package.json exports. Flat or layered policy is configured separately; no dummy package is generated.", { rules: ["ARCH-021", "ARCH-022", "ARCH-023"], coverage: "guidance" });
    const templateStart = nodes.length;
    const examplePackage = `${packages}/example-package`;
    dir(examplePackage, "package", "Reference template for a real reusable package. Add it when it has actual consumers; seed creates only the packages root.", { rules: ["ARCH-021", "ARCH-022"], coverage: "guidance" });
    file(`${examplePackage}/package.json`, "public-api", "Declare the package name and exports. Consumers import the package name or declared subpaths.", ["ARCH-021"], false);
    file(`${examplePackage}/tsconfig.json`, "configuration", "Own the package TypeScript scope; use rootDir/outDir when exports point to build output. Run repoatlas sync after adding a package.", ["TYPECHECK-001"], false);
    dir(`${examplePackage}/src`, "package", "Flat by default: organize implementation by responsibility. Select packagePolicy layout: layered explicitly to enforce internal layer direction.", { rules: ["ARCH-023"], coverage: "guidance" });
    file(`${examplePackage}/src/index.ts`, "public-api", "Public source entrypoint referenced by package exports or sourceEntrypoints. Export only a deliberate package API.", ["ARCH-021", "ARCH-019"], false);
    for (const node of nodes.slice(templateStart)) node.template = true;
  }
  if (tests) dir(tests, "tests", "Mirrored feature tests use tests/<feature>; external integration tests consume public APIs. Colocated tests are also supported.", { rules: ["TEST-001", "TEST-002", "ARCH-011"] });
  return { profile: options.profile, version: options.version, architecture: options, nodes };
}
