import fs from "node:fs";
import path from "node:path";

import typescript from "typescript";

import type { WorkspaceNode } from "#src/features/analysis/application/ports/out/workspace-operations-port.js";
import type { Owner } from "#src/features/analysis/domain/evidence-plan.js";
import { declaredTypeScriptProjects } from "#src/features/analysis/infrastructure/typescript/consumer-compiler.js";
import type { CompilerConfig } from "#src/features/analysis/infrastructure/typescript/consumer-compiler.js";

interface ProjectFailure { stage: string; kind: string; message: string; project?: string; workspaceId?: string; owner?: Owner }
interface ProjectGraph {
  projects: Map<string, ReturnType<typeof readWorkspaceTsProject>>;
  observedPaths: string[];
  edges: { from: string; to: string }[];
  errors?: (ProjectFailure & { project: string })[];
}
interface ProjectDiscovery {
  projects: { path: string; options: typescript.CompilerOptions; fileNames: string[]; references: string[]; owner: Owner; workspaceId: string }[];
  errors: ProjectFailure[];
  observedPaths?: string[];
}

type ProjectOwner = WorkspaceNode & { workspaceId?: string };
interface Inventory { nodes: ProjectOwner[] }

const relative = (root: string, file: string) => path.relative(root, file).split(path.sep).join("/");
const isInside = (parent: string, child: string) => parent === child || child.startsWith(`${parent}${path.sep}`);
const TS_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts"]);

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function toolConfig(config?: CompilerConfig) {
  return config?.tooling ?? config ?? {};
}

function workspaceOwnerLookup(root: string, inventory: Inventory) {
  const ownersByDirectory = new Map<string, ProjectOwner>();
  for (const node of inventory.nodes) {
    const directory = path.resolve(root, node.root ?? ".");
    if (!ownersByDirectory.has(directory)) ownersByDirectory.set(directory, node);
  }
  return (absolutePath: string) => {
    let directory = absolutePath;
    for (;;) {
      const owner = ownersByDirectory.get(directory);
      if (owner && isInside(directory, absolutePath)) return owner.managed === false ? null : owner;
      const parent = path.dirname(directory);
      if (parent === directory) return null;
      directory = parent;
    }
  };
}

function readWorkspaceTsProject(root: string, ownerForPath: ReturnType<typeof workspaceOwnerLookup>, configPath: string, observedPaths: Set<string>) {
  const absoluteConfig = path.resolve(root, configPath);
  if (!isInside(path.resolve(root), absoluteConfig)) throw new Error(`TypeScript project path escapes the repository root: ${configPath}.`);
  if (!fs.existsSync(absoluteConfig)) throw new Error(`TypeScript project "${relative(root, absoluteConfig)}" does not exist.`);
  const host = { ...typescript.sys, readFile(filename: string, encoding?: string) {
    observedPaths.add(path.resolve(filename));
    return typescript.sys.readFile(filename, encoding);
  } };
  const read = typescript.readConfigFile(absoluteConfig, host.readFile.bind(host));
  if (read.error) throw new Error(typescript.flattenDiagnosticMessageText(read.error.messageText, "\n"));
  const parsed = typescript.parseJsonConfigFileContent(read.config, host, path.dirname(absoluteConfig), undefined, absoluteConfig);
  const configErrors = parsed.errors.filter((entry) => entry.code !== 18003);
  if (configErrors.length) throw new Error(typescript.formatDiagnostics(configErrors, {
    getCanonicalFileName: (file) => relative(root, file), getCurrentDirectory: () => root, getNewLine: () => "\n",
  }));
  const ownerNode = ownerForPath(absoluteConfig);
  if (!ownerNode) throw new Error(`TypeScript project "${relative(root, absoluteConfig)}" belongs to an unmanaged owner or no declared owner.`);
  for (const file of parsed.fileNames) {
    if (!isInside(path.resolve(root), path.resolve(file))) throw new Error(`TypeScript project "${relative(root, absoluteConfig)}" includes a file outside the repository root: ${file}.`);
    const fileOwner = ownerForPath(path.resolve(file));
    if (!fileOwner || fileOwner.id !== ownerNode.id) throw new Error(`TypeScript project "${relative(root, absoluteConfig)}" includes a file owned by another or unmanaged workspace: ${relative(root, path.resolve(file))}.`);
  }
  const references = (parsed.projectReferences ?? []).map((reference) => typescript.resolveProjectReferencePath(reference));
  for (const referencePath of references) {
    if (!isInside(path.resolve(root), referencePath)) throw new Error(`TypeScript project reference escapes the repository root: ${referencePath}.`);
    const referenceOwner = ownerForPath(referencePath);
    if (!referenceOwner) throw new Error(`TypeScript project reference "${relative(root, referencePath)}" belongs to an unmanaged workspace or no declared owner.`);
  }
  return { id: relative(root, absoluteConfig), configPath: absoluteConfig, parsed, typescript,
    ownerNode, references: references.map((value) => relative(root, value)), files: parsed.fileNames.map((value) => path.resolve(value)) };
}

export function buildWorkspaceProjectGraph(root: string, inventory: Inventory, configuredProjects: readonly string[], { allowPartial = false } = {}): ProjectGraph {
  const ownerForPath = workspaceOwnerLookup(root, inventory);
  const projects = new Map<string, ReturnType<typeof readWorkspaceTsProject>>();
  const edges: { from: string; to: string }[] = [];
  const active = new Set<string>();
  const failed = new Map<string, { stage: string; kind: string; project: string; message: string; workspaceId?: string; owner?: Owner }>();
  const observedPaths = new Set<string>();
  const visit = (projectPath: string, parent: string | null = null): boolean => {
    const absolute = path.resolve(root, projectPath);
    const id = relative(root, absolute);
    if (parent) edges.push({ from: parent, to: id });
    if (active.has(id)) throw new Error(`TypeScript project reference cycle includes "${id}".`);
    if (failed.has(id)) return false;
    if (projects.has(id)) return true;
    active.add(id);
    try {
      observedPaths.add(absolute);
      const project = readWorkspaceTsProject(root, ownerForPath, absolute, observedPaths);
      if (!project.ownerNode) throw new Error(`TypeScript project "${id}" is outside a declared owner.`);
      projects.set(id, project);
      for (const reference of project.references) {
        if (visit(reference, id) === false) throw new Error(`TypeScript project "${id}" depends on unavailable project "${reference}".`);
      }
      return true;
    } catch (error) {
      if (!allowPartial) throw error;
      const node = ownerForPath(absolute);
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
  return { projects, observedPaths: [...observedPaths], edges: edges.filter(({ from, to }) => projects.has(from) && projects.has(to)),
    ...(allowPartial ? { errors: [...failed.values()] } : {}) };
}

/** Discover explicit TypeScript projects and their references without compiling or emitting files. */
export function discoverWorkspaceProjects({ root, config, inventory }: { root?: string; config?: CompilerConfig; inventory: Inventory }): ProjectDiscovery {
  const absoluteRoot = path.resolve(root ?? process.cwd());
  const tooling = toolConfig(config);
  const configured = declaredTypeScriptProjects(tooling);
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
      workspaceId: project.ownerNode.workspaceId ?? project.ownerNode.id,
    }));
    return { projects, errors: graph.errors ?? [], observedPaths: graph.observedPaths };
  } catch (error) {
    return { projects: [], errors: [{ stage: "typecheck", kind: "project-graph", message: errorMessage(error) }] };
  }
}

/** Read the optional aggregate lint project without treating it as a typecheck owner. */
export function discoverWorkspaceLintProject({ root, config }: { root?: string; config?: CompilerConfig } = {}): { files: string[]; errors: ProjectFailure[] } {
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
    const read = typescript.readConfigFile(absoluteConfig, typescript.sys.readFile.bind(typescript.sys));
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

export function workspaceReferenceOutputsExist(project: ReturnType<typeof readWorkspaceTsProject>): boolean | null {
  const { typescript, parsed } = project;
  if (!parsed.projectReferences?.length && !parsed.options.composite) return true;
  const sourceFiles = project.files.filter((file) => TS_EXTENSIONS.has(path.extname(file).toLowerCase()));
  if (sourceFiles.length === 0) return true;
  if (typeof typescript.getOutputFileNames !== "function") return null;
  const expected = new Set<string>();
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
