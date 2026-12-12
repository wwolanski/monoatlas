import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import { minimatch } from "minimatch";
import ts from "typescript";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";

import { resolveRepositoryConfig } from "#src/features/configuration/domain/resolve-config.js";
import { configurationFileForPath, loadConfigurationFiles, patchConfigurationFiles } from "#src/features/configuration/infrastructure/adapters/out/configuration-files.js";
import { detectRepositoryLayout } from "#src/features/configuration/infrastructure/adapters/out/repository-layout.js";
import { resolveRepositoryRoot } from "#src/features/repository/infrastructure/adapters/out/repository-root.js";
import { assertSafeWriteTargets, writeFilesAtomically } from "#src/features/repository/infrastructure/adapters/out/safe-write.js";
import {
  createScaffoldState,
  getValue,
  managedFields,
  parseScaffoldFile,
  setValue,
  SYNC_STATE_FILE,
} from "#src/features/seed/infrastructure/adapters/out/workspace/scaffold-state.js";
import { getScaffoldFiles } from "#src/features/seed/infrastructure/adapters/out/workspace/scaffold.js";

const equal = isDeepStrictEqual;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const identity = (value) => isObject(value) && typeof value.path === "string"
  ? value.path : JSON.stringify(value);
const INITIAL_SYNC_TARGETS = [
  ".monoatlas/config.yaml",
  ".monoatlas/knip.json",
  ".monoatlas/sync-state.json",
];

// Compare generated values with the last discovery, retaining user edits.
function reconcile(current, previous, detected) {
  if (equal(current, previous)) return detected;
  if (current === undefined) return previous === undefined ? detected : undefined;
  if (Array.isArray(current) && (Array.isArray(detected) || detected === undefined)) {
    const before = new Map((previous ?? []).map((item) => [identity(item), item]));
    const after = new Map((detected ?? []).map((item) => [identity(item), item]));
    const result = [];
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
    for (const key of new Set([...Object.keys(previous ?? {}), ...Object.keys(detected ?? {})])) {
      const value = reconcile(current[key], previous?.[key], detected?.[key]);
      if (value === undefined) delete result[key];
      else result[key] = value;
    }
    return result;
  }
  return current;
}

function reconcileWorkspaces(current, previous, detected) {
  const merged = reconcile(current, previous, detected);
  // A custom project glob describes an intentional Knip analysis scope.
  // Expanding it with broad defaults would undo that choice.
  for (const [directory, workspace] of Object.entries(current ?? {})) {
    if (merged?.[directory] && workspace.project !== undefined &&
        !equal(workspace.project, previous?.[directory]?.project)) {
      merged[directory].project = workspace.project;
    }
  }
  return merged;
}

function readState(file, source) {
  if (source === null) return { version: 1, files: {} };
  const state = JSON.parse(source);
  if (state.version !== 1 || !isObject(state.files) || !isObject(state.files["config.yaml"])) {
    throw new Error(`Invalid ${SYNC_STATE_FILE}; restore its versioned copy before running matlas sync.`);
  }
  return state;
}

function updateYamlNode(document, keys, value) {
  const node = document.getIn(keys, true);
  if (value === undefined) {
    document.deleteIn(keys);
  } else if (isSeq(node) && Array.isArray(value)) {
    const existing = new Map(node.items.map((item) => [identity(item?.toJSON?.() ?? item), item]));
    node.items = value.map((item) => {
      const previous = existing.get(identity(item));
      if (previous && equal(previous.toJSON(), item)) return previous;
      return document.createNode(item);
    });
  } else if (isMap(node) && isObject(value)) {
    for (const key of node.items.map((pair) => pair.key.value)) {
      if (!Object.hasOwn(value, key)) node.delete(key);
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
function updateJsonContents(name, source, changes) {
  const parsed = ts.parseJsonText(name, source);
  const edits = [];
  const insertions = new Map();
  for (const { keys, after } of changes) {
    let node = parsed.statements[0]?.expression;
    for (const [index, key] of keys.entries()) {
      const property = node?.properties?.find((item) => item.name?.text === key);
      if (!property) {
        if (!ts.isObjectLiteralExpression(node)) {
          throw new Error(`${name}: ${keys.slice(0, index).join(".")} must be an object before syncing.`);
        }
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
    const indentation = source.slice(source.lastIndexOf("\n", start) + 1, start).match(/^\s*/)[0];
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

export function syncWorkspace(root = process.cwd(), { dryRun = false } = {}) {
  const repositoryRoot = resolveRepositoryRoot(root);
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
  const resolvedConfig = resolveRepositoryConfig(configurationFiles.parsed, repositoryRoot);
  const statePath = path.join(directory, SYNC_STATE_FILE);
  const stateSource = fs.existsSync(statePath) ? fs.readFileSync(statePath, "utf8") : null;
  const previous = readState(statePath, stateSource);
  const configSource = configurationFiles.files.get(".monoatlas/config.yaml").source;
  const currentConfig = configurationFiles.parsed;
  // Tooling paths are explicit repository-relative executor inputs. Omit null
  // values while discovering metadata so newly present scopes can be proposed;
  // architecture ownership never supplies or guesses these paths.
  const detectedPaths = Object.fromEntries(Object.entries(resolvedConfig.tooling.paths)
    .filter(([, value]) => value !== null));
  // Owner roots are explicit metadata scopes, independent of optional tooling
  // paths. Unmanaged and undeclared workspaces do not supply TS projects.
  const managedWorkspaceRoots = [
    ...resolvedConfig.model.applications,
    ...resolvedConfig.model.packages,
  ].map(({ root: workspaceRoot }) => workspaceRoot);
  const detected = detectRepositoryLayout(repositoryRoot, {
    paths: detectedPaths,
    managedWorkspaceRoots,
  });
  const initialFiles = getScaffoldFiles(repositoryRoot, detected);
  const initialState = createScaffoldState(initialFiles);
  const baseline = previous.files["config.yaml"] ?? {};
  const effectivePaths = reconcile(currentConfig.tooling.paths, baseline.tooling?.paths, initialState.files["config.yaml"].tooling.paths);
  const layout = detectRepositoryLayout(repositoryRoot, {
    paths: { ...detectedPaths, ...effectivePaths },
    managedWorkspaceRoots,
  });
  const knipPath = path.join(directory, "knip.json");
  const currentKnip = fs.existsSync(knipPath)
    ? parseScaffoldFile("knip.json", fs.readFileSync(knipPath, "utf8")) : {};
  layout.unmanagedScopes = [...new Set([
    ...layout.unmanagedScopes,
    ...resolvedConfig.model.unmanaged.map(({ root: workspaceRoot }) => workspaceRoot),
  ])];
  const detectedKnipIgnores = layout.unmanagedScopes.length ? layout.unmanagedScopes : undefined;
  const knipIgnores = reconcile(currentKnip.ignoreWorkspaces, previous.files["knip.json"]?.ignoreWorkspaces, detectedKnipIgnores);
  layout.excludedKnipWorkspaces = layout.workspaceDirectories.filter((workspace) =>
    (knipIgnores ?? []).some((pattern) => minimatch(workspace, pattern)) ||
    (currentConfig.tooling.ignores ?? []).some((pattern) =>
      minimatch(`${workspace}/`, pattern) && minimatch(`${workspace}/src/index.ts`, pattern)));
  const files = getScaffoldFiles(repositoryRoot, layout);
  const state = createScaffoldState(files);
  assertSafeWriteTargets(repositoryRoot, [
    ...Object.keys(state.files).map((name) => `.monoatlas/${name}`),
    `.monoatlas/${SYNC_STATE_FILE}`,
  ], { allowMissingParents: true });
  // Remember detected tooling defaults, not owner or architecture declarations.
  state.files["config.yaml"].tooling.paths = initialState.files["config.yaml"].tooling.paths;
  const changes = [];
  const writes = [];
  const preserved = [];
  const removedWorkspaceBaselines = [];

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
    const fileChanges = [];
    const merged = structuredClone(current);
    const fields = managedFields(name);
    for (const keys of fields) {
      const fieldFile = name === "config.yaml" ? configurationFileForPath(configurationFiles, keys) : `.monoatlas/${name}`;
      const value = getValue(current, keys);
      const generated = getValue(next, keys);
      const after = name === "knip.json" && keys[0] === "workspaces"
        ? reconcileWorkspaces(value, getValue(before, keys), generated)
        : name === "config.yaml" && keys.join(".") === "tooling.tools.typecheck.projects" &&
            Array.isArray(value) && Array.isArray(getValue(before, keys)) &&
            !equal(value, getValue(before, keys)) &&
            value.every((project) => !(getValue(before, keys) ?? []).includes(project))
          // A wholly replaced project list is an authored scope, not a discovery list.
          ? value
          : reconcile(value, getValue(before, keys), generated);
      if (name === "knip.json" && keys.join(".") === "workspaces") {
        for (const [workspace, configured] of Object.entries(value ?? {})) {
          if (!Object.hasOwn(getValue(before, keys) ?? {}, workspace) ||
              Object.hasOwn(generated ?? {}, workspace) ||
              !Object.hasOwn(after ?? {}, workspace) ||
              equal(configured, getValue(before, keys)?.[workspace])) continue;
          preserved.push({
            file: `.monoatlas/${name}`,
            field: `workspaces.${workspace}`,
            workspace,
            reason: "removed-workspace-config-preserved",
          });
          removedWorkspaceBaselines.push([
            workspace,
            getValue(before, keys)[workspace],
          ]);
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
    if (fileChanges.length === 0) continue;
    let contents;
    if (name === "config.yaml") {
      if (configurationFiles.files.size > 1) {
        const configurationWrites = patchConfigurationFiles(configurationFiles, merged);
        assertSafeWriteTargets(repositoryRoot, configurationWrites.map(({ path: file }) => file), { allowMissingParents: true });
        for (const configurationWrite of configurationWrites) {
          writes.push({
            name: configurationWrite.path.slice(".monoatlas/".length),
            contents: configurationWrite.contents,
            expected: configurationWrite.expected,
          });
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
  if (removedWorkspaceBaselines.length && state.files["knip.json"]) {
    state.files["knip.json"].workspaces ??= {};
    for (const [workspace, baseline] of removedWorkspaceBaselines) {
      state.files["knip.json"].workspaces[workspace] = baseline;
    }
  }
  const stateContents = `${JSON.stringify(state, null, 2)}\n`;
  if (!fs.existsSync(statePath) || fs.readFileSync(statePath, "utf8") !== stateContents) {
    writes.push({ name: SYNC_STATE_FILE, contents: stateContents, expected: stateSource });
  }
  // All files are parsed and all edits prepared before the first write, including
  // dry-run. No scaffold, provider, extension, or package-script mutation occurs.
  if (!dryRun) {
    writeFilesAtomically(repositoryRoot, writes.map(({ name, contents, expected }) => ({
      path: `.monoatlas/${name}`,
      contents,
      expected,
    })));
  }
  return {
    root: repositoryRoot,
    dryRun,
    changes,
    files: writes.map(({ name }) => `.monoatlas/${name}`),
    preserved,
    baselineMissing: !previous.files["config.yaml"],
  };
}
