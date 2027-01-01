import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import { minimatch } from "minimatch";
import ts from "typescript";
import { isNode, isMap, isScalar, isSeq, parseDocument } from "yaml";

import { isArchitectureDefaultsConfig } from "#src/features/architecture/index.js";
import { resolveRepositoryConfig } from "#src/features/configuration/index.js";
import { configurationFileForPath, loadConfigurationFiles, patchConfigurationFiles } from "#src/features/configuration/node.js";
import { detectRepositoryLayout } from "#src/features/configuration/workspace.js";
import { assertSafeWriteTargets } from "#src/features/repository/observations.js";
import { observeRepositorySelection } from "#src/features/repository/selection.js";
import type { RepositorySelection } from "#src/features/repository/selection.js";
import type { SyncWorkspaceResult } from "#src/features/seed/application/ports/out/types/sync-workspace-port.js";
import type { SeedScaffoldLayout } from "#src/features/seed/domain/scaffold-layout.types.js";
import { createScaffoldState, isObject, getValue, managedFields, parseScaffoldFile, setValue, SYNC_STATE_FILE } from "#src/features/seed/infrastructure/workspace/scaffold-state.js";
import type { Mapping } from "#src/features/seed/infrastructure/workspace/scaffold-state.types.js";

const equal = isDeepStrictEqual;
type FileChange = SyncWorkspaceResult["changes"][number];
type Preserved = SyncWorkspaceResult["preserved"][number];
type FieldChange = FileChange & { keys: string[] };
type Write = { name: string; contents: string; expected: string | null };
const identity = (value: unknown) => isObject(value) && typeof value.path === "string"
  ? value.path : JSON.stringify(value);
function patterns(value: unknown, field: string): string[] {
  if (value == null) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new Error(`${field} must be an array of strings.`);
  }
  return value;
}

function preserveAggregateTooling(
  layout: SeedScaffoldLayout, selectedProject: string | null | undefined, managedWorkspaceRoots: readonly string[],
  sourceProjects: readonly string[], checkProjects: readonly string[],
): SeedScaffoldLayout {
  if (selectedProject !== "tsconfig.json" || layout.frontendRoot === "." || !managedWorkspaceRoots.includes(layout.frontendRoot) ||
      sourceProjects.includes(selectedProject) || checkProjects.includes(selectedProject) ||
      !layout.typescriptProjects.some((project) => project.startsWith(layout.frontendRoot + "/"))) return layout;
  return { ...layout, frontendProjects: layout.frontendProjects.filter((project) => project !== selectedProject),
    typescriptProjects: layout.typescriptProjects.filter((project) => project !== selectedProject) };
}

function findExcludedKnipWorkspaces(
  layout: SeedScaffoldLayout, currentKnip: Mapping, previous: ReturnType<typeof readState>, toolingIgnores: readonly string[],
): string[] {
  const detectedKnipIgnores = layout.unmanagedScopes.length ? layout.unmanagedScopes : undefined;
  const knipIgnores = reconcile(currentKnip.ignoreWorkspaces, getValue(previous.files["knip.json"], ["ignoreWorkspaces"]), detectedKnipIgnores);
  const ignorePatterns = patterns(knipIgnores, "knip.json ignoreWorkspaces");
  return layout.workspaceDirectories.filter((workspace) =>
    ignorePatterns.some((pattern) => minimatch(workspace, pattern)) ||
    toolingIgnores.some((pattern) =>
      minimatch(`${workspace}/`, pattern) && minimatch(`${workspace}/src/index.ts`, pattern)));
}

function reconcileManagedValue(name: string, keys: string[], value: unknown, prior: unknown, generated: unknown): unknown {
  if (name === "knip.json" && keys[0] === "workspaces") return reconcileWorkspaces(value, prior, generated);
  const replacedProjectList = name === "config.yaml" && keys.join(".") === "tooling.tools.typecheck.projects" &&
    Array.isArray(value) && Array.isArray(prior) && !equal(value, prior) && value.every((project) => !prior.includes(project));
  // A wholly replaced project list is an authored scope, not a discovery list.
  return replacedProjectList ? value : reconcile(value, prior, generated);
}

const INITIAL_SYNC_TARGETS = [
  ".monoatlas/config.yaml",
  ".monoatlas/knip.json",
  ".monoatlas/sync-state.json",
];

// Compare generated values with the last discovery, retaining user edits.
function reconcile(current: unknown, previous: unknown, detected: unknown): unknown {
  if (equal(current, previous)) return detected;
  if (current === undefined) return previous === undefined ? detected : undefined;
  if (Array.isArray(current) && (Array.isArray(detected) || detected === undefined)) {
    const before = new Map((Array.isArray(previous) ? previous : []).map((item: unknown) => [identity(item), item] as const));
    const after = new Map((detected ?? []).map((item: unknown) => [identity(item), item] as const));
    const result: unknown[] = [];
    for (const item of current) {
      const key = identity(item);
      if (!before.has(key)) result.push(item);
      else {
        const merged = reconcile(item, before.get(key), after.get(key));
        if (merged !== undefined) result.push(merged);
      }
    }
    const present = new Set(current.map(identity));
    for (const [key, item] of after) {
      if (!present.has(key) && !before.has(key)) result.push(item);
    }
    return result;
  }
  if (isObject(current) && (isObject(detected) || detected === undefined)) {
    const result = { ...current };
    const prior = isObject(previous) ? previous : {};
    for (const key of new Set([...Object.keys(prior), ...Object.keys(detected ?? {})])) {
      const value = reconcile(current[key], prior[key], detected?.[key]);
      if (value === undefined) delete result[key];
      else result[key] = value;
    }
    return result;
  }
  return current;
}

function reconcileWorkspaces(current: unknown, previous: unknown, detected: unknown) {
  const merged = reconcile(current, previous, detected);
  if (!isObject(current) || !isObject(merged)) return merged;
  // A custom project glob describes an intentional Knip analysis scope.
  // Expanding it with broad defaults would undo that choice.
  for (const [directory, workspace] of Object.entries(current)) {
    const target = merged[directory];
    if (isObject(target) && isObject(workspace) && workspace.project !== undefined &&
        !equal(workspace.project, getValue(previous, [directory, "project"]))) {
      target.project = workspace.project;
    }
  }
  return merged;
}

function readState(source: string | null): { files: Mapping; version: number } {
  if (source === null) return { version: 1, files: {} };
  const state: unknown = JSON.parse(source);
  if (!isObject(state) || state.version !== 1 || !isObject(state.files) || !isObject(state.files["config.yaml"])) {
    throw new Error(`Invalid ${SYNC_STATE_FILE}; restore its versioned copy before running matlas sync.`);
  }
  return { version: state.version, files: state.files };
}

function updateYamlNode(document: ReturnType<typeof parseDocument>, keys: string[], value: unknown) {
  const node: unknown = document.getIn(keys, true);
  if (value === undefined) {
    document.deleteIn(keys);
  } else if (isSeq(node) && Array.isArray(value)) {
    const existing = new Map(node.items.map((item) => [identity(isNode(item) ? item.toJSON() ?? item : item), item]));
    node.items = value.map((item) => {
      const previous = existing.get(identity(item));
      if (isNode(previous) && equal(previous.toJSON(), item)) return previous;
      return document.createNode(item);
    });
  } else if (isMap(node) && isObject(value)) {
    for (const { key } of [...node.items]) {
      if (isScalar(key) && typeof key.value === "string" && !Object.hasOwn(value, key.value)) node.delete(key.value);
    }
    for (const [key, item] of Object.entries(value)) {
      updateYamlNode(document, [...keys, key], item);
    }
  } else if (isScalar(node) && (value === null || typeof value !== "object")) {
    node.value = value;
  } else {
    document.setIn(keys, value);
  }
}

// JSONC is used by tsconfig files. Change only the managed property values so
// unrelated compiler options, comments and formatting survive synchronization.
function updateJsonContents(name: string, source: string, changes: FieldChange[]) {
  const parsed = ts.parseJsonText(name, source);
  const edits = [];
  const insertions = new Map<ts.ObjectLiteralExpression, Mapping>();
  for (const { keys, after } of changes) {
    let node: ts.Expression | undefined = parsed.statements[0]?.expression;
    for (const [index, key] of keys.entries()) {
      if (!node || !ts.isObjectLiteralExpression(node)) {
        throw new Error(`${name}: ${keys.slice(0, index).join(".")} must be an object before syncing.`);
      }
      const property: ts.PropertyAssignment | undefined = node.properties.find((item): item is ts.PropertyAssignment =>
        ts.isPropertyAssignment(item) && (ts.isIdentifier(item.name) || ts.isStringLiteral(item.name)) && item.name.text === key);
      if (!property) {
        const value = insertions.get(node) ?? {};
        setValue(value, keys.slice(index), after);
        insertions.set(node, value);
        node = undefined;
        break;
      }
      node = property.initializer;
    }
    if (!node) continue;
    if (after === undefined) throw new Error(`${name}: cannot remove ${keys.join(".")} automatically.`);
    const start = node.getStart(parsed);
    const indentation = source.slice(source.lastIndexOf("\n", start) + 1, start).match(/^\s*/)?.[0] ?? "";
    const text = JSON.stringify(after, null, 2).replaceAll("\n", `\n${indentation}`);
    edits.push({ start, end: node.end, text });
  }
  for (const [node, value] of insertions) {
    const last = node.properties.at(-1);
    if (last && !node.properties.hasTrailingComma) {
      edits.push({ start: last.end, end: last.end, text: "," });
    }
    const propertyText = JSON.stringify(value, null, 2).slice(2, -2);
    edits.push({ start: node.end - 1, end: node.end - 1, text: `\n${propertyText}\n` });
  }
  for (const edit of edits.sort((left, right) => right.start - left.start)) {
    source = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
  }
  return source;
}

export function prepareWorkspaceSync(
  repositoryRoot: string, getScaffoldFiles: (root: string, layout: SeedScaffoldLayout, selection?: RepositorySelection) => Record<string, string>,
): { changes: FileChange[]; writes: Write[]; preserved: Preserved[]; baselineMissing: boolean } {
  const directory = path.join(repositoryRoot, ".monoatlas");
  const configPath = path.join(directory, "config.yaml");
  // Check managed paths before reading them so a linked config cannot redirect
  // the planner to data outside this repository. Missing init files stay valid
  // here so the command can keep its existing initialization error.
  assertSafeWriteTargets(repositoryRoot, INITIAL_SYNC_TARGETS, { allowMissingParents: true });
  if (!fs.existsSync(configPath)) {
    throw new Error("No .monoatlas/config.yaml found. Run matlas init before matlas sync.");
  }
  // Validate the input before planning writes. Layout validation is deliberately
  // deferred: stale paths are precisely what synchronization can repair.
  const configurationFiles = loadConfigurationFiles(repositoryRoot);
  const authoredConfig = configurationFiles.authored;
  const resolvedConfig = resolveRepositoryConfig(configurationFiles.parsed, repositoryRoot);
  const toolingIgnores = patterns(resolvedConfig.tooling.ignores, "tooling.ignores");
  const selection = observeRepositorySelection(repositoryRoot, {
    respectGitignore: resolvedConfig.tooling.respectGitignore !== false,
    ignores: toolingIgnores,
  });
  const statePath = path.join(directory, SYNC_STATE_FILE);
  const stateSource = fs.existsSync(statePath) ? fs.readFileSync(statePath, "utf8") : null;
  const previous = readState(stateSource);
  const configSource = configurationFiles.files.get(".monoatlas/config.yaml")!.source;
  const currentConfig = configurationFiles.parsed;
  if (!isObject(currentConfig)) throw new Error("Expected a repository configuration mapping.");
  // Tooling paths are explicit repository-relative executor inputs. Omit null
  // values while discovering metadata so newly present scopes can be proposed;
  // architecture ownership never supplies or guesses these paths.
  const configuredPaths = resolvedConfig.tooling.paths;
  if (!isObject(configuredPaths)) throw new Error("Expected a tooling.paths mapping.");
  const detectedPaths = Object.fromEntries(Object.entries(configuredPaths)
    .filter(([, value]) => value !== null));
  // Owner roots are explicit metadata scopes, independent of optional tooling
  // paths. Unmanaged and undeclared workspaces do not supply TS projects.
  const managedWorkspaceRoots = [
    ...resolvedConfig.model.applications,
    ...resolvedConfig.model.packages,
  ].map(({ root: workspaceRoot }) => workspaceRoot);
  const selectedProject = typeof configuredPaths.tsconfig === "string" ? configuredPaths.tsconfig : null;
  const sourceProjects = patterns(getValue(currentConfig, ["tooling", "typescript", "projects"]), "tooling.typescript.projects");
  const checkProjects = patterns(getValue(currentConfig, ["tooling", "tools", "typecheck", "projects"]), "tooling.tools.typecheck.projects");
  // A root project can configure aggregate tooling for a nested application.
  // Keep the explicit selection of owned compiler projects during discovery.
  const preserve = (layout: SeedScaffoldLayout) => preserveAggregateTooling(layout, selectedProject, managedWorkspaceRoots, sourceProjects, checkProjects);
  const detected = preserve(detectRepositoryLayout(repositoryRoot, {
    paths: detectedPaths,
    managedWorkspaceRoots,
    selection,
  }));
  const initialFiles = getScaffoldFiles(repositoryRoot, detected, selection);
  const initialState = createScaffoldState(initialFiles);
  const baseline = previous.files["config.yaml"] ?? {};
  const pathKeys = ["tooling", "paths"];
  const initialPaths = getValue(initialState.files["config.yaml"], pathKeys);
  const effectivePaths = reconcile(getValue(currentConfig, pathKeys), getValue(baseline, pathKeys), initialPaths);
  if (!isObject(effectivePaths)) throw new Error("Expected a tooling.paths mapping.");
  const layout = preserve(detectRepositoryLayout(repositoryRoot, {
    paths: { ...detectedPaths, ...effectivePaths },
    managedWorkspaceRoots,
    selection,
  }));
  const knipPath = path.join(directory, "knip.json");
  const currentKnip = fs.existsSync(knipPath)
    ? parseScaffoldFile("knip.json", fs.readFileSync(knipPath, "utf8")) : {};
  layout.unmanagedScopes = [...new Set([
    ...layout.unmanagedScopes,
    ...resolvedConfig.model.unmanaged.map(({ root: workspaceRoot }) => workspaceRoot),
  ])];
  const excludedKnipWorkspaces = findExcludedKnipWorkspaces(layout, currentKnip, previous, toolingIgnores);
  const files = getScaffoldFiles(repositoryRoot, { ...layout, excludedKnipWorkspaces }, selection);
  const state = createScaffoldState(files);
  assertSafeWriteTargets(repositoryRoot, [
    ...Object.keys(state.files).map((name) => `.monoatlas/${name}`),
    `.monoatlas/${SYNC_STATE_FILE}`,
  ], { allowMissingParents: true });
  // Remember detected tooling defaults, not owner or architecture declarations.
  setValue(state.files["config.yaml"], pathKeys, initialPaths);
  const changes: FileChange[] = [];
  const writes: Write[] = [];
  const preserved: Preserved[] = [];
  const removedWorkspaceBaselines = new Map<string, unknown>();

  for (const [name, next] of Object.entries(state.files)) {
    const filePath = path.join(directory, name);
    if (!fs.existsSync(filePath)) {
      writes.push({ name, contents: files[name], expected: null });
      changes.push({ file: `.monoatlas/${name}`, field: "", action: "create", after: next });
      continue;
    }
    const source = name === "config.yaml" ? configSource : fs.readFileSync(filePath, "utf8");
    const current = name === "config.yaml" ? currentConfig : parseScaffoldFile(name, source);
    const before = previous.files[name] ?? (name === "config.yaml" ? baseline : {});
    const fileChanges: FieldChange[] = [];
    const merged = structuredClone(current);
    const fields = managedFields(name);
    for (const keys of fields) {
      const fieldFile = name === "config.yaml" ? configurationFileForPath(configurationFiles, keys) : `.monoatlas/${name}`;
      const value = getValue(current, keys);
      const generated = getValue(next, keys);
      const prior = getValue(before, keys);
      const after = reconcileManagedValue(name, keys, value, prior, generated);
      if (name === "knip.json" && keys.join(".") === "workspaces" && isObject(value) && isObject(prior) && isObject(after)) {
        for (const [workspace, configured] of Object.entries(value)) {
          if (!Object.hasOwn(prior, workspace) ||
              Object.hasOwn(generated ?? {}, workspace) ||
              !Object.hasOwn(after, workspace) ||
              equal(configured, prior[workspace])) continue;
          preserved.push({
            file: `.monoatlas/${name}`,
            field: `workspaces.${workspace}`,
            workspace,
            reason: "removed-workspace-config-preserved",
          });
          removedWorkspaceBaselines.set(workspace, prior[workspace]);
        }
      }
      if (!equal(value, after)) {
        setValue(merged, keys, after);
        const change = { file: fieldFile, field: keys.join("."), before: value, after };
        fileChanges.push({ ...change, keys });
        changes.push(change);
      } else if (!equal(value, generated)) {
        preserved.push({ file: fieldFile, field: keys.join(".") });
      }
    }
    const formatConfig = name === "config.yaml" && isArchitectureDefaultsConfig(authoredConfig);
    if (fileChanges.length === 0 && !formatConfig) continue;
    let contents;
    if (name === "config.yaml") {
      if (configurationFiles.files.size > 1) {
        const target = formatConfig ? { ...authoredConfig, tooling: merged.tooling } : merged;
        const configurationWrites = patchConfigurationFiles(configurationFiles, target, formatConfig ? "layout" : undefined);
        assertSafeWriteTargets(repositoryRoot, configurationWrites.map(({ path: file }) => file), { allowMissingParents: true });
        for (const configurationWrite of configurationWrites) {
          if (configurationWrite.contents === null) throw new Error(`Sync cannot remove a declared owner fragment: ${configurationWrite.path}.`);
          writes.push({
            name: configurationWrite.path.slice(".monoatlas/".length),
            contents: configurationWrite.contents,
            expected: configurationWrite.expected,
          });
          if (!fileChanges.some(({ file }) => file === configurationWrite.path)) {
            changes.push({ file: configurationWrite.path, field: "configuration layout", action: "format", after: "canonical" });
          }
        }
        continue;
      }
      const document = parseDocument(source);
      for (const change of fileChanges) updateYamlNode(document, change.keys, change.after);
      contents = document.toString();
    } else if (name.startsWith("tsconfig")) {
      contents = updateJsonContents(name, source, fileChanges);
    } else {
      contents = `${JSON.stringify(merged, null, 2)}\n`;
    }
    parseScaffoldFile(name, contents);
    writes.push({ name, contents, expected: source });
  }
  if (removedWorkspaceBaselines.size && state.files["knip.json"]) {
    for (const [workspace, baseline] of removedWorkspaceBaselines) {
      setValue(state.files["knip.json"], ["workspaces", workspace], baseline);
    }
  }
  const stateContents = `${JSON.stringify(state, null, 2)}\n`;
  if (!fs.existsSync(statePath) || fs.readFileSync(statePath, "utf8") !== stateContents) {
    writes.push({ name: SYNC_STATE_FILE, contents: stateContents, expected: stateSource });
  }
  return { changes, writes, preserved, baselineMissing: !previous.files["config.yaml"] };
}
