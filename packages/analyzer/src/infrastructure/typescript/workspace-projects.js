import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const relative = (root, file) => path.relative(root, file).split(path.sep).join("/");
const isInside = (parent, child) => parent === child || child.startsWith(`${parent}${path.sep}`);
const TS_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts"]);

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function toolConfig(config) {
  return config?.tooling ?? config ?? {};
}

function ownerNodeForPath(root, inventory, absolutePath) {
  const owner = [...inventory.nodes]
    .filter((node) => isInside(path.resolve(root, node.root ?? "."), absolutePath))
    .sort((a, b) => path.resolve(root, b.root ?? ".").length - path.resolve(root, a.root ?? ".").length)[0] ?? null;
  return owner?.managed === false ? null : owner;
}

function requireFrom(filename) {
  return createRequire(filename);
}

function loadTypeScript(configPath) {
  try { return requireFrom(configPath)("typescript"); }
  catch { return requireFrom(import.meta.url)("typescript"); }
}

function tsconfigForReference(typescript, configPath, referencePath) {
  const resolved = path.resolve(path.dirname(configPath), referencePath);
  if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) return path.join(resolved, "tsconfig.json");
  if (path.extname(resolved).toLowerCase() === ".json") return resolved;
  return path.join(resolved, "tsconfig.json");
}

function readWorkspaceTsProject(root, inventory, configPath) {
  const absoluteConfig = path.resolve(root, configPath);
  if (!isInside(path.resolve(root), absoluteConfig)) throw new Error(`TypeScript project path escapes the repository root: ${configPath}.`);
  if (!fs.existsSync(absoluteConfig)) throw new Error(`TypeScript project "${relative(root, absoluteConfig)}" does not exist.`);
  const typescript = loadTypeScript(absoluteConfig);
  if (typeof typescript.sys?.readFile !== "function" || typeof typescript.readConfigFile !== "function" ||
      typeof typescript.parseJsonConfigFileContent !== "function") {
    throw new Error(`TypeScript for "${relative(root, absoluteConfig)}" does not expose the compiler API required for project discovery. The Node server reference uses TypeScript 5.9.3.`);
  }
  const read = typescript.readConfigFile(absoluteConfig, typescript.sys.readFile);
  if (read.error) throw new Error(typescript.flattenDiagnosticMessageText(read.error.messageText, "\n"));
  const parsed = typescript.parseJsonConfigFileContent(read.config, typescript.sys, path.dirname(absoluteConfig), undefined, absoluteConfig);
  const configErrors = parsed.errors.filter((entry) => entry.code !== 18003);
  if (configErrors.length) throw new Error(typescript.formatDiagnostics(configErrors, {
    getCanonicalFileName: (file) => relative(root, file), getCurrentDirectory: () => root, getNewLine: () => "\n",
  }));
  const ownerNode = ownerNodeForPath(root, inventory, absoluteConfig);
  if (!ownerNode) throw new Error(`TypeScript project "${relative(root, absoluteConfig)}" belongs to an unmanaged owner or no declared owner.`);
  for (const file of parsed.fileNames) {
    if (!isInside(path.resolve(root), path.resolve(file))) throw new Error(`TypeScript project "${relative(root, absoluteConfig)}" includes a file outside the repository root: ${file}.`);
    const fileOwner = ownerNodeForPath(root, inventory, path.resolve(file));
    if (!fileOwner || fileOwner.id !== ownerNode.id) throw new Error(`TypeScript project "${relative(root, absoluteConfig)}" includes a file owned by another or unmanaged workspace: ${relative(root, path.resolve(file))}.`);
  }
  const references = (parsed.projectReferences ?? []).map((reference) => tsconfigForReference(typescript, absoluteConfig, reference.path));
  for (const referencePath of references) {
    if (!isInside(path.resolve(root), referencePath)) throw new Error(`TypeScript project reference escapes the repository root: ${referencePath}.`);
    const referenceOwner = ownerNodeForPath(root, inventory, referencePath);
    if (!referenceOwner) throw new Error(`TypeScript project reference "${relative(root, referencePath)}" belongs to an unmanaged workspace or no declared owner.`);
  }
  return { id: relative(root, absoluteConfig), configPath: absoluteConfig, parsed, typescript,
    ownerNode, references: references.map((value) => relative(root, value)), files: parsed.fileNames.map((value) => path.resolve(value)) };
}

export function buildWorkspaceProjectGraph(root, inventory, configuredProjects, { allowPartial = false } = {}) {
  const projects = new Map();
  const edges = [];
  const active = new Set();
  const failed = new Map();
  const visit = (projectPath, parent = null) => {
    const absolute = path.resolve(root, projectPath);
    const id = relative(root, absolute);
    if (parent) edges.push({ from: parent, to: id });
    if (active.has(id)) throw new Error(`TypeScript project reference cycle includes "${id}".`);
    if (failed.has(id)) return false;
    if (projects.has(id)) return true;
    active.add(id);
    try {
      const project = readWorkspaceTsProject(root, inventory, absolute);
      if (!project.ownerNode) throw new Error(`TypeScript project "${id}" is outside a declared owner.`);
      projects.set(id, project);
      for (const reference of project.references) {
        if (visit(reference, id) === false) throw new Error(`TypeScript project "${id}" depends on unavailable project "${reference}".`);
      }
      return true;
    } catch (error) {
      if (!allowPartial) throw error;
      const node = ownerNodeForPath(root, inventory, absolute);
      projects.delete(id);
      failed.set(id, { stage: "typecheck", kind: "project-graph", project: id,
        ...(node ? { workspaceId: node.workspaceId ?? node.id, owner: structuredClone(node.owner ?? { kind: "repository" }) } : {}),
        message: errorMessage(error) });
      return false;
    } finally {
      active.delete(id);
    }
  };
  for (const configured of configuredProjects) visit(configured);
  return { projects, edges: edges.filter(({ from, to }) => projects.has(from) && projects.has(to)),
    ...(allowPartial ? { errors: [...failed.values()] } : {}) };
}

/** Discover explicit TypeScript projects and their references without compiling or emitting files. */
export function discoverWorkspaceProjects({ root, config, inventory } = {}) {
  const absoluteRoot = path.resolve(root ?? process.cwd());
  const tooling = toolConfig(config);
  const configured = [...new Set([
    ...(Array.isArray(tooling.typescript?.projects) ? tooling.typescript.projects : []),
    ...(Array.isArray(tooling.tools?.typecheck?.projects) ? tooling.tools.typecheck.projects : []),
  ])];
  if (!Array.isArray(configured) || configured.some((entry) => typeof entry !== "string" || entry.length === 0)) {
    return { projects: [], errors: [{ stage: "typecheck", kind: "configuration", message: "TypeScript projects must be explicit repository-relative paths." }] };
  }
  if (configured.some((entry) => path.isAbsolute(entry) || entry === ".." || entry.startsWith(`..${path.sep}`) || entry.startsWith("../"))) {
    return { projects: [], errors: [{ stage: "typecheck", kind: "scope", message: "TypeScript project paths must be repository-relative and must not escape the repository root." }] };
  }
  if (!configured.length) return { projects: [], errors: [] };
  try {
    const graph = buildWorkspaceProjectGraph(absoluteRoot, inventory, configured, { allowPartial: true });
    const projects = [...graph.projects.values()].map((project) => ({
      path: project.id,
      options: project.parsed.options,
      fileNames: [...project.files],
      references: project.references.map((reference) => path.resolve(absoluteRoot, reference)),
      owner: project.ownerNode.owner && typeof project.ownerNode.owner === "object" ? structuredClone(project.ownerNode.owner) : { kind: "repository" },
      workspaceId: project.ownerNode.workspaceId,
    }));
    return { projects, errors: graph.errors };
  } catch (error) {
    return { projects: [], errors: [{ stage: "typecheck", kind: "project-graph", message: errorMessage(error) }] };
  }
}

/** Read the optional aggregate lint project without treating it as a typecheck owner. */
export function discoverWorkspaceLintProject({ root, config } = {}) {
  const absoluteRoot = path.resolve(root ?? process.cwd());
  const tooling = toolConfig(config);
  const configured = tooling.typescript?.lintProject;
  if (configured === undefined || configured === null || configured === "") return { files: [], errors: [] };
  if (typeof configured !== "string" || path.isAbsolute(configured) || configured === ".." || configured.startsWith("../") || configured.startsWith(`..${path.sep}`)) {
    return { files: [], errors: [{ stage: "eslint", kind: "scope", message: "TypeScript lint project paths must be repository-relative and must not escape the repository root." }] };
  }
  try {
    const absoluteConfig = path.resolve(absoluteRoot, configured);
    if (!absoluteConfig.startsWith(`${absoluteRoot}${path.sep}`)) throw new Error(`TypeScript lint project path escapes the repository root: ${configured}.`);
    if (!fs.existsSync(absoluteConfig)) throw new Error(`TypeScript lint project "${relative(absoluteRoot, absoluteConfig)}" does not exist.`);
    const typescript = loadTypeScript(absoluteConfig);
    const read = typescript.readConfigFile(absoluteConfig, typescript.sys.readFile);
    if (read.error) throw new Error(typescript.flattenDiagnosticMessageText(read.error.messageText, "\n"));
    const parsed = typescript.parseJsonConfigFileContent(read.config, typescript.sys, path.dirname(absoluteConfig), undefined, absoluteConfig);
    const configErrors = parsed.errors.filter((entry) => entry.code !== 18003);
    if (configErrors.length) throw new Error(typescript.formatDiagnostics(configErrors, {
      getCanonicalFileName: (file) => relative(absoluteRoot, file), getCurrentDirectory: () => absoluteRoot, getNewLine: () => "\n",
    }));
    const files = parsed.fileNames.map((file) => path.resolve(file));
    for (const file of files) {
      if (!file.startsWith(`${absoluteRoot}${path.sep}`)) throw new Error(`TypeScript lint project includes a file outside the repository root: ${file}.`);
    }
    return { files, errors: [] };
  } catch (error) {
    return { files: [], errors: [{ stage: "eslint", kind: "project-graph", message: errorMessage(error) }] };
  }
}

export function workspaceReferenceOutputsExist(project) {
  const { typescript, parsed } = project;
  if (!parsed.projectReferences?.length && !parsed.options.composite) return true;
  const sourceFiles = project.files.filter((file) => TS_EXTENSIONS.has(path.extname(file).toLowerCase()));
  if (sourceFiles.length === 0) return true;
  if (typeof typescript.getOutputFileNames !== "function") return null;
  const expected = new Set();
  for (const file of sourceFiles) {
    try {
      for (const output of typescript.getOutputFileNames(parsed, file, typescript.sys.useCaseSensitiveFileNames)) {
        if (/\.d\.(?:ts|mts|cts)$/i.test(output)) expected.add(output);
      }
    } catch { return null; }
  }
  if (expected.size === 0) return true;
  return [...expected].every((file) => fs.existsSync(file));
}

export function resolveWorkspaceTsc(project) {
  let require = requireFrom(project.configPath);
  let typescriptEntry;
  try { typescriptEntry = require.resolve("typescript"); }
  catch { require = requireFrom(import.meta.url); typescriptEntry = require.resolve("typescript"); }
  const manifestPath = path.resolve(path.dirname(typescriptEntry), "../package.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const bin = typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.tsc;
  return { bin: path.resolve(path.dirname(manifestPath), bin), version: manifest.version ?? project.typescript.version };
}
