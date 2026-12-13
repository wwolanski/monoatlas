import { canonicalJson } from "#src/features/architecture/primitives.js";
import { jsonObject } from "#src/features/changes/application/json-document.js";
import type { PlanContext } from "#src/features/changes/application/monorepo-plan.types.js";
import type { PlanningServices, RepositoryDraft } from "#src/features/changes/application/planning-services.types.js";

type PathApi = PlanningServices["path"];
interface Source { root: string; declaration: { workspaceId: string; name?: string }; unit?: object | null }
interface Rename { source: Source; change: { name?: string }; targetRoot: string }

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const inside = (parent: string, child: string) => parent === "." || parent === child || child.startsWith(`${parent}/`);
const dependencyFields = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
const selectorPattern = /(--workspace(?:=|\s+)|-w(?:=|\s+)|--filter(?:=|\s+)|-F(?:=|\s+))([^\s"'`]+)/g;

function normalized(value: string, pathApi: PathApi) {
  return pathApi.posix.normalize(value.replaceAll("\\", "/").replace(/^\.\//, ""));
}

function remapPath(value: string, sourceRoot: string, targetRoot: string, pathApi: PathApi) {
  const path = normalized(value, pathApi);
  if (!inside(sourceRoot, path)) return path;
  return path === sourceRoot ? targetRoot : `${targetRoot}${path.slice(sourceRoot.length)}`;
}

function relativeTarget<T>(value: T, oldImporterRoot: string, newImporterRoot: string, sourceRoot: string, targetRoot: string, pathApi: PathApi, allowBare = false) {
  if (typeof value !== "string" || (!allowBare && !value.startsWith(".")) || pathApi.posix.isAbsolute(value) ||
      /^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)) return value;
  const oldTarget = normalized(pathApi.posix.join(oldImporterRoot, value), pathApi);
  if (!inside(sourceRoot, oldTarget) && oldImporterRoot === newImporterRoot) return value;
  const newTarget = remapPath(oldTarget, sourceRoot, targetRoot, pathApi);
  let relative = pathApi.posix.relative(newImporterRoot, newTarget);
  if (!relative || relative === ".") return value;
  if (value.startsWith("./") && !relative.startsWith(".")) relative = `./${relative}`;
  return relative;
}

function moveImporterRoot(workspaceRoot: string, sourceRoot: string, targetRoot: string, pathApi: PathApi) {
  return remapPath(workspaceRoot, sourceRoot, targetRoot, pathApi);
}

function rewriteLocalProtocol(value: unknown, oldImporterRoot: string, newImporterRoot: string, sourceRoot: string, targetRoot: string, pathApi: PathApi) {
  if (typeof value !== "string") return value;
  const match = /^(file:|link:)(.*)$/.exec(value);
  if (!match || !match[2] || pathApi.posix.isAbsolute(match[2]) || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(match[2])) return value;
  const oldTarget = normalized(pathApi.posix.join(oldImporterRoot, match[2]), pathApi);
  if (!inside(sourceRoot, oldTarget) && oldImporterRoot === newImporterRoot) return value;
  const newTarget = remapPath(oldTarget, sourceRoot, targetRoot, pathApi);
  let relative = pathApi.posix.relative(newImporterRoot, newTarget);
  if (!relative.startsWith(".")) relative = `./${relative}`;
  return `${match[1]}${relative}`;
}

function rewriteSelector(value: string, sourceName: string | undefined, targetName: string | undefined, sourceRoot: string, targetRoot: string, pathApi: PathApi) {
  let changed = false;
  const contents = value.replace(selectorPattern, (whole: string, option: string, selector: string) => {
    let next = selector;
    if (sourceName && targetName && (selector === sourceName || selector.startsWith(`${sourceName}/`) ||
        selector.startsWith(`${sourceName}...`) || selector.startsWith(`${sourceName}^`))) {
      next = `${targetName}${selector.slice(sourceName.length)}`;
    } else if (sourceRoot !== targetRoot) {
      const clean = selector.startsWith("./") ? selector.slice(2) : selector;
      const normalizedSelector = normalized(clean, pathApi);
      if ((selector.startsWith("./") || selector === sourceRoot || selector.startsWith(`${sourceRoot}/`)) &&
          inside(sourceRoot, normalizedSelector)) {
        const normalizedTarget = remapPath(normalizedSelector, sourceRoot, targetRoot, pathApi);
        next = `${selector.startsWith("./") ? "./" : ""}${normalizedTarget}`;
      }
    }
    if (next !== selector) changed = true;
    return `${option}${next}`;
  });
  return { value: contents, changed };
}

function workspaceForDocument(parsed: RepositoryDraft, filename: string, pathApi: PathApi) {
  return Object.entries(parsed.workspaces ?? {}).filter(([, workspace]) =>
    inside(normalized(workspace.root, pathApi), normalized(filename, pathApi)))
    .sort((left, right) => right[1].root.length - left[1].root.length)[0]?.[0] ?? null;
}

function addConsumer(consumers: Set<string>, parsed: RepositoryDraft, filename: string, source: Source, pathApi: PathApi) {
  const workspaceId = workspaceForDocument(parsed, filename, pathApi);
  if (workspaceId && workspaceId !== source.declaration.workspaceId) consumers.add(workspaceId);
}

function updateManifest(context: PlanContext, { filename, workspaceId, source, change, targetRoot, consumers }: Rename & { filename: string; workspaceId: string; consumers: Set<string> }) {
  if (context.observe(filename).kind !== "file") return;
  const original = context.read(filename);
  let manifest: Record<string, unknown>;
  try { manifest = jsonObject(original, filename); }
  catch (error) {
    context.task("review-owner-manifest", filename, `Review this manifest manually before completing the owner rename: ${(error instanceof Error ? error.message : String(error))}`);
    return;
  }
  let changed = false;
  const pathApi = context.adapter.path;
  const oldImporterRoot = workspaceId === "$root" ? "." : context.parsed.workspaces[workspaceId]?.root ?? ".";
  const newImporterRoot = moveImporterRoot(oldImporterRoot, source.root, targetRoot, pathApi);

  if (change.name) {
    if (workspaceId === source.declaration.workspaceId && manifest.name !== change.name) {
      manifest.name = change.name;
      changed = true;
    }
    for (const field of dependencyFields) {
      const declarations = manifest[field];
      if (!object(declarations) || !Object.hasOwn(declarations, source.declaration.name!)) continue;
      if (Object.hasOwn(declarations, change.name)) {
        context.block("dependency-name-collision", filename, `Preserve both ${field} declarations and resolve their roles before renaming.`);
        continue;
      }
      declarations[change.name] = declarations[source.declaration.name!];
      delete declarations[source.declaration.name!];
      changed = true;
      addConsumer(consumers, context.parsed, filename, source, pathApi);
    }
  }

  for (const field of dependencyFields) {
    const declarations = manifest[field];
    if (!object(declarations)) continue;
    for (const [name, range] of Object.entries(declarations)) {
      const next = rewriteLocalProtocol(range, oldImporterRoot, newImporterRoot, source.root, targetRoot, pathApi);
      if (next !== range) {
        declarations[name] = next;
        changed = true;
        addConsumer(consumers, context.parsed, filename, source, pathApi);
      }
    }
  }

  if (object(manifest.scripts)) {
    for (const [name, script] of Object.entries(manifest.scripts)) {
      if (typeof script !== "string") continue;
      const result = rewriteSelector(script, source.declaration.name, change.name, source.root, targetRoot, pathApi);
      if (result.changed) {
        manifest.scripts[name] = result.value;
        changed = true;
        addConsumer(consumers, context.parsed, filename, source, pathApi);
      } else if (change.name && script.includes(source.declaration.name!) || targetRoot !== source.root && script.includes(source.root)) {
        context.task("review-workspace-script-selector", filename,
          `Review script "${name}" for a package selector that refers to the renamed owner; only recognized npm and pnpm workspace selectors are updated automatically.`);
      }
    }
  }

  if (filename === "package.json" && targetRoot !== source.root && !source.unit) {
    try {
      const update = context.adapter.addNpmWorkspaceTarget(`${JSON.stringify(manifest, null, 2)}\n`, targetRoot);
      if (update.excluded) context.block("workspace-target-excluded", targetRoot, "Preserve the root npm workspace exclusion and choose an included target.");
      else if (update.changed) { manifest = jsonObject(update.contents, filename); changed = true; }
    } catch (error) {
      context.task("update-workspace-paths", filename, `Review npm workspace paths manually: ${(error instanceof Error ? error.message : String(error))}`);
    }
  }

  if (changed) {
    const contents = `${JSON.stringify(manifest, null, 2)}\n`;
    if (contents !== original) context.update(filename, contents, "monorepo-owner-manifest");
  }
}

function rewriteTypeScriptConfig(context: PlanContext, filename: string, source: Source, change: Rename["change"], targetRoot: string, consumers: Set<string>) {
  if (context.observe(filename).kind !== "file") return;
  const original = context.read(filename);
  let config: Record<string, unknown>;
  try { config = jsonObject(original, filename); }
  catch (error) {
    context.task("update-project-paths", filename, `Review TypeScript paths and references manually; JSONC comments or syntax are not rewritten: ${(error instanceof Error ? error.message : String(error))}`);
    return;
  }
  let changed = false;
  let relevant = false;
  const compilerOptions = object(config.compilerOptions) ? config.compilerOptions : null;
  const oldBaseUrl = compilerOptions?.baseUrl;
  const pathApi = context.adapter.path;
  const oldImporterRoot = pathApi.posix.dirname(filename);
  const movedFilename = remapPath(filename, source.root, targetRoot, pathApi);
  const newImporterRoot = pathApi.posix.dirname(movedFilename);
  const markRelevant = () => { relevant = true; };

  for (const field of ["files", "include", "exclude"]) if (Array.isArray(config[field])) {
    config[field] = config[field].map((value: unknown) => {
      const next = relativeTarget(value, oldImporterRoot, newImporterRoot, source.root, targetRoot, pathApi, true);
      if (next !== value) { changed = true; markRelevant(); }
      return next;
    });
  }
  for (const field of ["rootDir", "outDir", "declarationDir", "tsBuildInfoFile"]) if (typeof compilerOptions?.[field] === "string") {
    const next = relativeTarget(compilerOptions[field], oldImporterRoot, newImporterRoot, source.root, targetRoot, pathApi, true);
    if (next !== compilerOptions[field]) { compilerOptions[field] = next; changed = true; markRelevant(); }
  }

  if (object(config.compilerOptions) && typeof config.compilerOptions.baseUrl === "string") {
    const next = relativeTarget(config.compilerOptions.baseUrl, oldImporterRoot, newImporterRoot, source.root, targetRoot, pathApi, true);
    if (next !== config.compilerOptions.baseUrl) {
      config.compilerOptions.baseUrl = next;
      changed = true;
      markRelevant();
    }
  }

  if (typeof config.extends === "string") {
    if (change.name && (config.extends === source.declaration.name! || config.extends.startsWith(`${source.declaration.name!}/`))) {
      config.extends = `${change.name}${config.extends.slice(source.declaration.name!.length)}`;
      changed = true; markRelevant();
    } else {
      const next = relativeTarget(config.extends, oldImporterRoot, newImporterRoot, source.root, targetRoot, pathApi);
      if (next !== config.extends) { config.extends = next; changed = true; markRelevant(); }
    }
  } else if (Array.isArray(config.extends)) {
    config.extends = config.extends.map((value: unknown) => {
      if (typeof value !== "string") return value;
      const next = change.name && (value === source.declaration.name! || value.startsWith(`${source.declaration.name!}/`))
        ? `${change.name}${value.slice(source.declaration.name!.length)}`
        : relativeTarget(value, oldImporterRoot, newImporterRoot, source.root, targetRoot, pathApi);
      if (next !== value) { changed = true; markRelevant(); }
      return next;
    });
  }

  if (Array.isArray(config.references)) {
    const seen = new Map<string, number>();
    for (const [index, reference] of (config.references as unknown[]).entries()) {
      if (!object(reference) || typeof reference.path !== "string") continue;
      const next = relativeTarget(reference.path, oldImporterRoot, newImporterRoot, source.root, targetRoot, pathApi, true);
      if (next !== reference.path) {
        const prior = seen.get(next);
        if (prior !== undefined) context.block("typescript-reference-collision", filename, `Two project references resolve to "${next}" after the owner move.`);
        reference.path = next;
        seen.set(next, index);
        changed = true; markRelevant();
      } else if (!seen.has(reference.path)) seen.set(reference.path, index);
    }
    const targets = config.references.flatMap((entry: unknown) => object(entry) && typeof entry.path === "string" ? [entry.path] : []);
    if (new Set(targets).size !== targets.length) context.block("typescript-reference-collision", filename, "Resolve duplicate project references before applying this move.");
  }

  if (compilerOptions && object(compilerOptions.paths)) {
    const paths = compilerOptions.paths;
    const rewritten = new Map<string, unknown>();
    for (const [key, values] of Object.entries(paths)) {
      let nextKey = key;
      if (change.name && (key === source.declaration.name! || key.startsWith(`${source.declaration.name!}/`))) {
        nextKey = `${change.name}${key.slice(source.declaration.name!.length)}`;
      }
      if (rewritten.has(nextKey) || nextKey !== key && Object.hasOwn(paths, nextKey)) {
        context.block("typescript-path-alias-collision", filename, `Preserve the existing TypeScript alias "${nextKey}" and resolve the rename collision.`);
        rewritten.set(key, values);
        continue;
      }
      let nextValues = values;
      if (Array.isArray(values)) nextValues = values.map((value: unknown) => {
        const baseUrl = typeof oldBaseUrl === "string"
          ? pathApi.posix.normalize(pathApi.posix.join(oldImporterRoot, oldBaseUrl)) : oldImporterRoot;
        const absoluteValue = typeof value === "string" && !pathApi.posix.isAbsolute(value)
          ? pathApi.posix.normalize(pathApi.posix.join(baseUrl, value)) : value;
        if (typeof absoluteValue !== "string" || !inside(source.root, absoluteValue) && oldImporterRoot === newImporterRoot) return value;
        const newAbsoluteValue = remapPath(absoluteValue, source.root, targetRoot, pathApi);
        const newBaseUrl = typeof compilerOptions.baseUrl === "string"
          ? pathApi.posix.normalize(pathApi.posix.join(newImporterRoot, compilerOptions.baseUrl)) : newImporterRoot;
        let relative = pathApi.posix.relative(newBaseUrl, newAbsoluteValue);
        if (typeof value === "string" && value.startsWith("./") && !relative.startsWith(".")) relative = `./${relative}`;
        if (relative !== value) markRelevant();
        return relative;
      });
      if (nextKey !== key || canonicalJson(nextValues) !== canonicalJson(values)) {
        rewritten.set(nextKey, nextValues);
        changed = true;
        if (nextKey !== key) markRelevant();
      } else rewritten.set(key, values);
    }
    compilerOptions.paths = Object.fromEntries(rewritten);
  }

  if (relevant) addConsumer(consumers, context.parsed, filename, source, pathApi);
  if (changed) {
    const contents = `${JSON.stringify(config, null, 2)}\n`;
    if (contents !== original) context.update(filename, contents, "monorepo-owner-project-paths");
  }
}

function typeScriptCandidates(context: PlanContext) {
  const candidates = new Set(["tsconfig.json", "tsconfig.eslint.json"]);
  const tooling = context.parsed.tooling ?? {};
  const typescript = tooling.typescript ?? {};
  for (const value of [...(typescript.projects ?? []), typescript.lintProject, ...(tooling.tools?.typecheck?.projects ?? [])]) {
    if (typeof value !== "string" || !value) continue;
    const normalizedValue = value.replaceAll("\\", "/").replace(/^\.\//, "");
    candidates.add(normalizedValue.endsWith(".json") ? normalizedValue : `${normalizedValue}/tsconfig.json`);
  }
  for (const workspace of Object.values(context.parsed.workspaces ?? {})) candidates.add(`${workspace.root}/tsconfig.json`);
  return [...candidates].sort();
}

/** Plan safe metadata edits for an explicit owner identity/root rename. */
export function planOwnerDocumentChanges(context: PlanContext, { source, change, targetRoot }: Rename): { consumers: string[]; } {
  const consumers = new Set<string>();
  const manifests = new Map([["$root", "package.json"], ...Object.entries(context.parsed.workspaces ?? {}).map(([id, entry]) => [id, entry.manifest!] as const)]);
  for (const [workspaceId, filename] of manifests) {
    updateManifest(context, { filename, workspaceId, source, change, targetRoot, consumers });
  }

  if (targetRoot !== source.root && !source.unit) {
    const workspaceFile = "pnpm-workspace.yaml";
    if (context.observe(workspaceFile).kind === "file") {
      try {
        const update = context.adapter.addPnpmWorkspaceTarget(context.read(workspaceFile), targetRoot);
        if (update.excluded) context.block("workspace-target-excluded", targetRoot, "Choose a target included by the pnpm workspace declaration.");
        else if (update.changed) context.update(workspaceFile, update.contents, "monorepo-workspace");
      } catch (error) {
        context.task("update-workspace-paths", workspaceFile, `Review pnpm workspace paths manually: ${(error instanceof Error ? error.message : String(error))}`);
      }
    }
  }

  for (const filename of typeScriptCandidates(context)) {
    rewriteTypeScriptConfig(context, filename, source, change, targetRoot, consumers);
  }

  return { consumers: [...consumers].sort() };
}
