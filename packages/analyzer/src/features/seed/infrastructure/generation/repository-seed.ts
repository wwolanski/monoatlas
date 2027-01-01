import type { RepositoryModelConfig, SeedProjectEntry } from "#src/features/architecture/index.js";
import {
  CODEGRAPH_GITIGNORE_LINES, CONSUMER_TYPESCRIPT_PACKAGE, CONSUMER_TYPESCRIPT_SPECIFIER, canonicalJson,
  seedContentFingerprint, seedDataFingerprint,
} from "#src/features/architecture/primitives.js";
import type { OwnerRef, RenderedEntry, RenderedOwner, Manifest } from "#src/features/seed/domain/generation/generation-model.types.js";
import { renderGeneratedTestingGuide } from "#src/features/seed/domain/generation/testing-guide.js";
import { authoredRepositoryConfigJson } from "#src/features/seed/infrastructure/generation/authored-repository-config.js";
import { relativeSeedPath } from "#src/features/seed/infrastructure/generation/relative-seed-path.js";
import { repositorySystemDevelopment } from "#src/features/seed/infrastructure/generation/system-development.js";

interface GeneratedConfig extends Partial<Manifest> {
  $schema?: string;
  extends?: string;
  include?: string[];
  exclude?: string[];
  project?: string[];
  entry?: string[];
  workspaces?: Record<string, GeneratedConfig>;
  rules?: unknown;
  compilerOptions?: { paths?: Record<string, string[]>; types?: string[]; noEmit?: boolean };
}
interface ScopedConfig { root: string; config: GeneratedConfig }

const lexical = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
const ownerRef = (owner: RenderedOwner) => ({ kind: owner.kind, id: owner.id, workspaceId: owner.workspaceId });
const entryFor = (path: string, content: string, owners: readonly OwnerRef[], code: string, message: string, technical = true) => ({
  kind: "file", path, content, nodeId: `repository.seed.${code}`, owner: "repository",
  contentKind: "base", role: "repository-metadata", description: message, open: false,
  required: true, rules: [], coverage: "guidance", provenance: [], technical,
  repositoryOwners: owners, reason: { code, message },
});

function assertNormalizedEntryPath(entry: RenderedEntry) {
  const value = entry?.path;
  if (typeof value !== "string" || value.startsWith("/") || /[\\:]/.test(value) ||
      value.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new TypeError(`Repository seed entry path "${String(value)}" must be a normalized repository-relative path without dot or traversal segments.`);
  }
}

function stableOwners(values: readonly OwnerRef[] | undefined) {
  const result = new Map<string, OwnerRef>();
  for (const owner of values || []) result.set([owner.kind, owner.id, owner.workspaceId].join("\0"), owner);
  return [...result.values()].sort((a, b) => lexical(a.kind, b.kind) || lexical(a.id, b.id) || lexical(a.workspaceId, b.workspaceId));
}

function replacePrefix(value: string, prefix: string) {
  if (typeof value !== "string") return value;
  if (value === prefix) return ".";
  return value.startsWith(prefix + "/") ? value.slice(prefix.length + 1) : value;
}

function mapStrings(value: unknown, map: (item: string) => string): unknown {
  if (typeof value === "string") return map(value);
  if (Array.isArray(value)) return value.map((entry) => mapStrings(entry, map));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, mapStrings(entry, map)]));
  return value;
}

function parseJson(content: string, label: string): GeneratedConfig & Manifest {
  try {
    const value: unknown = JSON.parse(content);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError();
    return value as GeneratedConfig & Manifest;
  }
  catch { throw new TypeError("Generated " + label + " is not valid JSON; the repository seed cannot preserve it safely."); }
}

function makeClientEntries(owner: RenderedOwner, entries: readonly RenderedEntry[]) {
  const output = [];
  const knipConfigs = [];
  const typeConfigs = [];
  const ignores = [];
  for (const entry of entries) {
    if (entry.kind === "directory") {
      output.push({ ...entry, repositoryOwners: [ownerRef(owner)] });
      continue;
    }
    const path = entry.path;
    if (path === ".monoatlas/config.yaml" || path === ".monoatlas/sync-state.json") continue;
    if (path === ".monoatlas/package.json") continue;
    if (path === ".gitignore") {
      ignores.push(...entry.content!.split(/\r?\n/));
      continue;
    }
    // Workspace-relative inputs are merged into the repository tooling files.
    if (path === ".monoatlas/knip.json") {
      const config = parseJson(entry.content!, path);
      const local = { ...config,
        project: (config.project || []).map((item) => replacePrefix(item, owner.root)),
        entry: (config.entry || []).map((item) => replacePrefix(item, owner.root)) };
      knipConfigs.push({ root: owner.root, config: local });
      continue;
    }
    if (path === ".monoatlas/tsconfig.eslint.json") {
      const config = parseJson(entry.content!, path);
      const local = { ...config, extends: "../tsconfig.json",
        include: (config.include || []).map((item) => "../" + replacePrefix(item.replace(/^\.\.\//, ""), owner.root)),
        exclude: (config.exclude || []).map((item) => item.replace(/^\.\.\//, "../")) };
      typeConfigs.push({ root: owner.root, config: local });
      continue;
    }
    if (path === "package.json") {
      const manifest = parseJson(entry.content!, path);
      manifest.name = "@monoatlas/" + owner.id;
      manifest.private = true;
      output.push({ ...entry, path: owner.root + "/package.json", content: json(manifest), repositoryOwners: [ownerRef(owner)] });
      continue;
    }
    if (path === "README.md") {
      output.push({ ...entry, path: owner.root + "/README.md", content: entry.content!.replaceAll(owner.root + "/", ""), repositoryOwners: [ownerRef(owner)] });
      continue;
    }
    if (["index.html", "vite.config.js", "playwright.config.js", "vitest.config.js", "tsconfig.json"].includes(path)) {
      let content = entry.content!.replaceAll(owner.root + "/", "").replaceAll("/" + owner.root + "/", "/");
      if (path === "tsconfig.json") {
        const config = parseJson(content, path);
        typeConfigs.push({ root: owner.root, config });
        config.compilerOptions = config.compilerOptions || {};
        if (config.compilerOptions.paths) {
          config.compilerOptions.paths = mapStrings(config.compilerOptions.paths, (item) => replacePrefix(item, owner.root)) as Record<string, string[]>;
        }
        config.include = (config.include || []).map((item) => item.replaceAll(owner.id + "/", ""));
        content = json(config);
      }
      output.push({ ...entry, path: owner.root + "/" + path, content, repositoryOwners: [ownerRef(owner)] });
      continue;
    }
    output.push({ ...entry, repositoryOwners: [ownerRef(owner)] });
  }
  return { entries: output, knipConfigs, typeConfigs, ignores };
}

function compareVersion(left: number[], right: number[]) {
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] || 0) - (right[index] || 0);
    if (difference) return difference;
  }
  return 0;
}

function parseEngine(range: string) {
  if (typeof range !== "string") return null;
  const lower = range.match(/(?:^|\s)>=\s*(\d+(?:\.\d+){0,2})/);
  const upper = range.match(/(?:^|\s)<\s*(\d+(?:\.\d+){0,2})/);
  if (!lower && !upper) return null;
  const parse = (value: string) => value.split(".").map(Number);
  return { lower: lower ? parse(lower[1]) : [0, 0, 0], upper: upper ? parse(upper[1]) : null };
}

function combinedEngine(ranges: readonly string[]) {
  const parsed = ranges.filter((range) => typeof range === "string")
    .map((range) => range.split("||").map(parseEngine).filter((item) => item !== null))
    .filter((alternatives) => alternatives.length);
  if (!parsed.length) return undefined;
  let intersection = parsed[0];
  for (const alternatives of parsed.slice(1)) {
    intersection = intersection.flatMap((left) => alternatives.flatMap((right) => {
      const lower = compareVersion(left.lower, right.lower) >= 0 ? left.lower : right.lower;
      const upper = [left.upper, right.upper].filter((item) => item !== null).sort(compareVersion)[0] || null;
      return upper && compareVersion(lower, upper) >= 0 ? [] : [{ lower, upper }];
    }));
  }
  if (!intersection.length) {
    throw new TypeError("Generated workspace Node engine ranges do not intersect; align owner runtime requirements before seeding.");
  }
  const version = (parts: number[]) => [parts[0], parts[1] || 0, parts[2] || 0].join(".");
  return [...new Set(intersection.sort((left, right) => compareVersion(left.lower, right.lower))
    .map(({ lower, upper }) => ">=" + version(lower) + (upper ? " <" + version(upper) : "")))].join(" || ");
}

function aggregateKnip(owners: readonly RenderedOwner[], knipConfigs: ScopedConfig[]) {
  const workspaces: Record<string, GeneratedConfig> = {};
  let schema;
  let rules: unknown;
  const addRules = (value: unknown) => {
    if (value === undefined) return;
    if (rules && canonicalJson(rules) !== canonicalJson(value)) {
      throw new TypeError("Rendered owners declare different Knip rules; align the owner configurations before seeding.");
    }
    rules = value;
  };
  for (const item of knipConfigs) {
    if (item.config.$schema !== undefined) {
      if (schema && schema !== item.config.$schema) throw new TypeError("Rendered owners declare different Knip schemas.");
      schema = item.config.$schema;
    }
    addRules(item.config.rules);
    const localWorkspaces = item.config.workspaces || { ".": item.config };
    for (const [key, value] of Object.entries(localWorkspaces)) {
      const workspace = key === "." ? item.root : item.root === "." ? key : item.root + "/" + key;
      const workspaceConfig = { ...value };
      delete workspaceConfig.$schema;
      delete workspaceConfig.workspaces;
      addRules(workspaceConfig.rules);
      delete workspaceConfig.rules;
      workspaces[workspace] = workspaceConfig;
    }
  }
  for (const owner of owners) {
    if (owner.kind === "package") workspaces[owner.root] = { entry: ["src/index.ts"], project: ["src/**/*.ts", "tests/**/*.mjs"] };
    if (owner.kind === "server" && !workspaces[owner.root]) {
      workspaces[owner.root] = { entry: ["src/app/bootstrap/main.ts", "tests/**/*.integration.test.ts"], project: ["src/**/*.ts", "tests/**/*.ts"] };
    }
  }
  if (owners.some((owner) => owner.entries.some((entry) => entry.path === ".monoatlas/index.js")) && !workspaces["."]) {
    workspaces["."] = { entry: [".monoatlas/index.js"] };
  }
  return { $schema: schema || "https://unpkg.com/knip@6/schema.json", ...(rules ? { rules } : {}),
    workspaces: Object.fromEntries(Object.entries(workspaces).sort(([a], [b]) => lexical(a, b))) };
}

function aggregateTypes(owners: readonly RenderedOwner[], typeConfigs: ScopedConfig[]) {
  const includes = new Set<string>();
  const pathAliases = new Map<string,string[]>();
  const types = new Set<string>();
  for (const owner of owners) {
    for (const extension of ["ts", "tsx", "mts", "cts"]) includes.add(owner.root + "/**/*." + extension);
  }
  for (const { root, config } of typeConfigs) {
    for (const [alias, values] of Object.entries(config.compilerOptions?.paths || {})) {
      const candidates = (Array.isArray(values) ? values : [values]).map((value) => {
        const normalized = replacePrefix(value.replace(/^\.\//, ""), ".");
        return root + "/" + normalized;
      });
      pathAliases.set(alias, [...new Set([...(pathAliases.get(alias) || []), ...candidates])].sort(lexical));
    }
    for (const type of config.compilerOptions?.types || []) types.add(type);
  }
  const compilerOptions = {
    target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", jsx: "react-jsx",
    lib: ["ES2023", "DOM", "DOM.Iterable"], noEmit: true, allowImportingTsExtensions: true,
    strict: true, skipLibCheck: true,
    ...(pathAliases.size ? { paths: Object.fromEntries([...pathAliases].sort(([a], [b]) => lexical(a, b))) } : {}),
    ...(types.size ? { types: [...types].sort(lexical) } : {}),
  };
  const project = { $schema: "https://json.schemastore.org/tsconfig",
    compilerOptions,
    include: [...includes].sort(lexical), exclude: ["**/node_modules/**", "**/dist/**", "**/coverage/**"] };
  const lintIncludes = typeConfigs.flatMap(({ root, config }) =>
    (config.include || []).map((path) => root + "/" + path.replace(/^\.\.\//, "").replace(/^\//, "")));
  return { project, lint: { $schema: project.$schema, extends: "./tsconfig.json",
    compilerOptions: { noEmit: true }, include: [...new Set([...lintIncludes, ...project.include])].sort(lexical), exclude: project.exclude } };
}

function linkSystemPackages(config: RepositoryModelConfig, owners: readonly RenderedOwner[], projected: RenderedEntry[], manifests: Map<string, Manifest>) {
  if (!config.system) return;
  const versions = new Map([...manifests.values()].map(({ name, version }) => [name, version]));
  const consumers = Object.values(config.system.consumers);
  for (const owner of owners.filter(({ kind }) => kind !== "package")) {
    const required = new Set(owner.packageDependencies);
    for (const consumer of consumers.filter(({ owner: id }) => id === owner.id)) {
      const contract = config.system.contracts[consumer.contract];
      required.add(config.packages[contract.owner].name);
    }
    if (!required.size) continue;
    const manifest = manifests.get(owner.root)!;
    manifest.dependencies = { ...manifest.dependencies };
    for (const name of required) {
      const version = versions.get(name);
      if (!version) throw new TypeError(`The generated workspace ${owner.root} requires a versioned package named ${name}.`);
      manifest.dependencies[name] = version;
    }
    projected.find(({ path }) => path === owner.root + "/package.json")!.content = json(manifest);
  }
}

function placeTypeProject(project: GeneratedConfig, target: string, baseProjectPath: string | null = null) {
  if (target === ".") throw new TypeError("Repository tooling TypeScript path cannot be the repository directory; choose a configuration file path.");
  const parentDepth = target.split("/").length - 1;
  const prefix = "../".repeat(parentDepth);
  const placed = {
    ...project,
    ...(project.include ? { include: project.include.map((entry) => prefix + entry) } : {}),
    ...(project.exclude ? { exclude: project.exclude.map((entry) => prefix + entry) } : {}),
  };
  if (project.compilerOptions?.paths) {
    const aliasPrefix = prefix || "./";
    placed.compilerOptions = { ...project.compilerOptions, paths: Object.fromEntries(Object.entries(project.compilerOptions.paths)
      .map(([alias, values]) => [alias, values.map((value) => aliasPrefix + value)])) };
  }
  if (baseProjectPath && Object.hasOwn(placed, "extends")) placed.extends = relativeSeedPath(target, baseProjectPath);
  return placed;
}

function addParents(entries: readonly RenderedEntry[]) {
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  for (const entry of [...byPath.values()]) {
    const segments = entry.path.split("/");
    for (let index = 1; index < segments.length; index += 1) {
      const path = segments.slice(0, index).join("/");
      const parent = byPath.get(path);
      if (parent && parent.kind === "file") throw new TypeError("Repository seed path is both a file and directory: " + path + ".");
      if (!parent) byPath.set(path, { kind: "directory", path, technical: true, contentKind: "structural",
        repositoryOwners: entry.repositoryOwners || [], reason: { code: "repository-seed-directory", message: "Parent directory for " + entry.path + "." } });
      else parent.repositoryOwners = stableOwners([...(parent.repositoryOwners || []), ...(entry.repositoryOwners || [])]);
    }
  }
  return [...byPath.values()].sort((a, b) => a.path.split("/").length - b.path.split("/").length || lexical(a.path, b.path));
}

interface CompositionInput<Owner extends RenderedOwner> {
  config: RepositoryModelConfig;
  owners: readonly Owner[];
}
interface ProjectOwner extends RenderedOwner {
  kind: "application" | "server" | "package";
  entries: readonly SeedProjectEntry[];
}
interface CompositionResult<Entry> {
  entries: Entry[];
  fingerprint: string;
}

/** Preserve project metadata when composing fully rendered owner entries. */
export function composeRepositorySeed(input: CompositionInput<ProjectOwner>): CompositionResult<SeedProjectEntry>;
export function composeRepositorySeed(input: CompositionInput<RenderedOwner>): CompositionResult<RenderedEntry>;
export function composeRepositorySeed({ config, owners }: CompositionInput<RenderedOwner>): CompositionResult<RenderedEntry> {
  const projected: RenderedEntry[] = [];
  const knipConfigs: ScopedConfig[] = [];
  const typeConfigs: ScopedConfig[] = [];
  const codeGraphIgnoreLines = new Set(CODEGRAPH_GITIGNORE_LINES);
  const ignores = new Set(["node_modules/", "dist/", "coverage/", "test-results/", "playwright-report/", ".monoatlas/plans/", ".monoatlas/transactions/"]);
  const manifests: Manifest[] = [];
  const projectOwners = () => {
    for (const owner of owners) {
      let result: { entries: RenderedEntry[]; knipConfigs: ScopedConfig[]; typeConfigs: ScopedConfig[]; ignores: string[] };
      if (owner.kind === "application" && owner.profile === "react-client") {
        result = makeClientEntries(owner, owner.entries);
        knipConfigs.push(...result.knipConfigs);
        typeConfigs.push(...result.typeConfigs);
        result.ignores.forEach((line) => { if (line.trim() && !codeGraphIgnoreLines.has(line)) ignores.add(line); });
      } else if (owner.kind === "server") {
        result = { entries: [], knipConfigs: [], typeConfigs: [], ignores: [] };
        for (const entry of owner.entries) {
          if (entry.path === "package.json") { manifests.push(parseJson(entry.content!, entry.path)); continue; }
          if (entry.path === ".monoatlas/config.yaml" || entry.path === ".monoatlas/AGENTS.md") continue;
          if (entry.path === owner.root + "/tsconfig.json") {
            typeConfigs.push({ root: owner.root, config: parseJson(entry.content!, entry.path) });
          }
          if (entry.path === ".monoatlas/knip.json") {
            knipConfigs.push({ root: owner.root, config: parseJson(entry.content!, entry.path) });
            continue;
          }
          result.entries.push({ ...entry, repositoryOwners: [ownerRef(owner)] });
        }
      } else result = { entries: owner.entries.map((entry) => ({ ...entry, repositoryOwners: [ownerRef(owner)] })),
        knipConfigs: [], typeConfigs: [], ignores: [] };

      for (const entry of result.entries) {
        if (entry.path === ".monoatlas/AGENTS.md") continue;
        if (entry.path === ".github/workflows/verify.yml") continue;
        if (config.system && (entry.path === owner.root + "/README.md" || entry.path === ".monoatlas/README.md")) continue;
        if (entry.path === ".gitignore") {
          entry.content!.split(/\r?\n/).filter((line) => line && !codeGraphIgnoreLines.has(line)).forEach((line) => ignores.add(line));
          continue;
        }
        if (entry.path.endsWith("/package.json")) manifests.push(parseJson(entry.content!, entry.path));
        projected.push(entry);
      }
    }
  };
  projectOwners();
  const workspaceRoots = owners.map((owner) => owner.root).sort(lexical);
  const scripts: Record<string,string> = {};
  const engines = [];
  for (const manifest of manifests) {
    if (manifest.engines && manifest.engines.node) engines.push(manifest.engines.node);
  }
  const manifestByRoot = new Map(projected.filter((entry) => entry.path.endsWith("/package.json"))
    .map((entry) => [entry.path.slice(0, -"/package.json".length), parseJson(entry.content!, entry.path)]));
  linkSystemPackages(config, owners, projected, manifestByRoot);
  const collectWorkspaceScripts = () => {
    const namesByWorkspace = new Map<string, string>();
    for (const owner of owners) {
      const manifest = manifestByRoot.get(owner.root);
      if (!manifest) continue;
      const previous = namesByWorkspace.get(manifest.name);
      if (previous) throw new TypeError(`Rendered workspaces ${previous} and ${owner.root} both use npm package name ${manifest.name}. Rename the package declaration or application ID before seeding.`);
      namesByWorkspace.set(manifest.name, owner.root);
      for (const name of Object.keys(manifest.scripts || {})) {
        scripts[name + ":" + owner.kind + ":" + owner.id] = "npm run " + name + " --workspace " + manifest.name;
      }
    }
  };
  collectWorkspaceScripts();
  const hasScript = (name: string) => owners.some((owner) => Object.hasOwn(manifestByRoot.get(owner.root)?.scripts || {}, name));
  const development = repositorySystemDevelopment(config, owners, manifestByRoot);
  const rootPackage = { name: "monoatlas-repository", private: true, type: "module", workspaces: workspaceRoots,
    ...(manifests.some((manifest) => manifest.devDependencies?.[CONSUMER_TYPESCRIPT_PACKAGE]) ? {
      overrides: { [CONSUMER_TYPESCRIPT_PACKAGE]: CONSUMER_TYPESCRIPT_SPECIFIER },
    } : {}),
    scripts: {
      check: "matlas check",
      ...(hasScript("build") ? { build: "npm run build --workspaces --if-present" } : {}),
      ...(hasScript("test") ? { test: "npm run test --workspaces --if-present" } : {}),
      ...(config.testingSystem?.gates.some(({ id }) => id === "generated-primary") ? {
        "tests:run": "matlas tests run --gate generated-primary",
        "tests:verify": "matlas tests verify --gate generated-primary",
      } : {}),
      ...development?.scripts,
      ...Object.fromEntries(Object.entries(scripts).sort(([a], [b]) => lexical(a, b))),
    },
    ...(engines.length ? { engines: { node: combinedEngine(engines) } } : {}) };
  const allOwners = owners.map(ownerRef);
  const addRepositoryMetadata = () => {
    if (development) projected.push(entryFor("scripts/dev.mjs", development.launcher, allOwners, "repository-system-dev",
      "Build and watch the shared packages and run the connected client and API."));
    projected.push(entryFor(".monoatlas/config.yaml", authoredRepositoryConfigJson(config), allOwners, "repository-design-config",
      "Complete explicit repository ownership configuration supplied by the repository design."));
    projected.push(entryFor(".monoatlas/AGENTS.md", renderGeneratedTestingGuide(config.testingSystem), allOwners, "repository-agent-guide",
      "MonoAtlas command discovery, architecture inspection and verification workflow."));
    projected.push(entryFor("package.json", json(rootPackage), allOwners, "repository-root-manifest",
      "Deterministic root workspace manifest composed from the declared owners."));
    const hasPrimaryGate = Boolean(config.testingSystem?.gates.some(({ id }) => id === "generated-primary"));
    projected.push(entryFor(".github/workflows/verify.yml", [
      "name: verify", "", "on: [push, pull_request]", "", "permissions:", "  contents: read", "",
      "jobs:", "  verify:", "    runs-on: ubuntu-latest", "    env:",
      "      MONOATLAS_TEST_WORKERS: 1", "      MONOATLAS_CI_TEST_WORKERS: 1", "    steps:",
      "      - uses: actions/checkout@v4", "      - uses: actions/setup-node@v4", "        with:",
      "          node-version: 24", "          cache: npm", "      - run: npm ci",
      ...(config.testingSystem?.suites.some(({ runner }) => runner === "playwright") ? ["      - run: npx playwright install --with-deps chromium"] : []),
      "      - run: npm run check",
      ...(hasPrimaryGate ? ["      - run: npm run tests:run", "      - run: npm run tests:verify"] : []),
      ...(hasScript("build") ? ["      - run: npm run build"] : []), "",
    ].join("\n"), allOwners, "repository-ci-workflow", "Runs the declared repository gate after dependency setup."));
    projected.push(entryFor("README.md", development?.readme ?? "# MonoAtlas repository seed\n\nGenerated from the complete explicit MonoAtlas repository design.\n\nInstall dependencies from the repository root with npm install. Run the scripts declared by each workspace package or use the generated root workspace scripts.\n\n`matlas check` runs the enabled repository checks. Other commands are listed in the [CLI reference](.monoatlas/AGENTS.md).\n",
      allOwners, "repository-root-readme", "Repository overview for the composed workspace.", false));
    const gitignoreLines = [...ignores].sort(lexical);
    if (gitignoreLines.length) gitignoreLines.push("");
    gitignoreLines.push(...CODEGRAPH_GITIGNORE_LINES);
    projected.push(entryFor(".gitignore", gitignoreLines.join("\n") + "\n", allOwners, "repository-root-gitignore",
      "Union of generated ignore entries from the rendered workspaces."));
  };
  addRepositoryMetadata();
  const tooling = config.tooling as { paths?: { tsconfig?: string }; typescript?: { lintProject?: string }; tools?: { knip?: { config?: string; project?: string; directory?: string }; typecheck?: { projects?: string[] } } };
  const knipPath = tooling.tools?.knip?.config || ".monoatlas/knip.json";
  const typescriptPath = tooling.paths?.tsconfig || ".monoatlas/tsconfig.json";
  const lintPath = tooling.typescript?.lintProject || ".monoatlas/tsconfig.eslint.json";
  const workspaceTypeConfigs = new Map(owners.flatMap(({ root }) => {
    const path = root + "/tsconfig.json";
    const entry = projected.find((item) => item.path === path && item.kind === "file");
    return entry ? [[path, parseJson(entry.content!, path)]] : [];
  }));
  const validateToolingTargets = () => {
    const toolingTargets = [[knipPath, "Knip config"], [typescriptPath, "TypeScript project"], [lintPath, "ESLint TypeScript project"]];
    for (const [target, label] of toolingTargets) {
      const owner = owners.find((item) => target === item.root || target.startsWith(item.root + "/"));
      const usesWorkspaceProject = label !== "Knip config" && workspaceTypeConfigs.has(target);
      if (owner && !usesWorkspaceProject) throw new TypeError(`Repository ${label} path ${target} is inside workspace ${owner.root}; choose a repository-level tooling path so the generated aggregate does not overwrite workspace configuration.`);
    }
  };
  validateToolingTargets();
  const rootKnipConfig = aggregateKnip(owners, knipConfigs);
  if (development) {
    const repository = rootKnipConfig.workspaces["."] ??= {};
    repository.entry = [...(repository.entry ?? []), "scripts/dev.mjs"];
  }
  projected.push(entryFor(knipPath, json(rootKnipConfig), allOwners,
    "repository-root-knip-config", "Merged Knip workspace entries from all rendered owners."));
  const types = aggregateTypes(owners, typeConfigs);
  const rootTypeConfig = workspaceTypeConfigs.get(typescriptPath) ?? placeTypeProject(types.project, typescriptPath);
  if (!workspaceTypeConfigs.has(typescriptPath)) projected.push(entryFor(typescriptPath, json(rootTypeConfig), allOwners,
    "repository-root-typescript-config", "Deterministic TypeScript project covering all generated owner workspaces."));
  const rootLintConfig = workspaceTypeConfigs.get(lintPath) ?? placeTypeProject(types.lint, lintPath, typescriptPath);
  if (lintPath !== typescriptPath && !workspaceTypeConfigs.has(lintPath)) projected.push(entryFor(lintPath, json(rootLintConfig), allOwners,
    "repository-root-eslint-typescript-config", "Deterministic ESLint TypeScript project covering all generated owner workspaces."));
  const syncState = {
    version: 1,
    files: {
      "config.yaml": {
        tooling: {
          paths: {},
          typescript: tooling.typescript,
          tools: {
            typecheck: { projects: tooling.tools?.typecheck?.projects ?? [] },
            knip: {
              directory: tooling.tools?.knip?.directory ?? null,
              project: tooling.tools?.knip?.project ?? null,
            },
          },
        },
      },
      "knip.json": {},
      "tsconfig.json": {
        include: rootTypeConfig.include,
        compilerOptions: { paths: rootTypeConfig.compilerOptions?.paths ?? {} },
      },
      "tsconfig.eslint.json": {
        include: rootLintConfig.include,
        extends: rootLintConfig.extends,
        compilerOptions: { paths: rootLintConfig.compilerOptions?.paths ?? {} },
      },
    },
  };
  projected.push(entryFor(".monoatlas/sync-state.json", canonicalJson(syncState, 2) + "\n", allOwners, "repository-root-sync-state",
    "Initial synchronization baseline for the composed repository tooling metadata."));

  for (const entry of projected) assertNormalizedEntryPath(entry);

  const byPath = new Map<string, RenderedEntry>();
  for (const entry of projected) {
    const previous = byPath.get(entry.path);
    if (previous && previous.kind !== entry.kind) throw new TypeError("Repository seed path " + entry.path + " is both a file and directory.");
    if (previous && previous.kind === "file" && previous.content !== entry.content) {
      throw new TypeError("Rendered owners produce different content at " + entry.path + ". Give each owner a distinct workspace root or use a supported renderer preset.");
    }
    if (previous) {
      previous.repositoryOwners = stableOwners([...(previous.repositoryOwners || []), ...(entry.repositoryOwners || [])]);
      previous.technical = Boolean(previous.technical || entry.technical);
    } else byPath.set(entry.path, { ...entry, repositoryOwners: stableOwners(entry.repositoryOwners) });
  }
  const entries = addParents([...byPath.values()]).map((entry) => entry.kind === "file"
    ? { ...entry, contentFingerprint: seedContentFingerprint(entry.content!) } : entry);
  return { entries, fingerprint: seedDataFingerprint(entries) };
}
