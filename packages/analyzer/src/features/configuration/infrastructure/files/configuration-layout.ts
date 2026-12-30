import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import { isAlias, isMap, isNode, isScalar, isSeq, parseDocument } from "yaml";

import { isArchitectureDefaultsConfig } from "#src/features/architecture/index.js";
import { checkConfigurationLayoutV4, checkConfigurationPresentation, groups, includes, target } from "#src/features/configuration/domain/configuration-layout.js";
import { ConfigurationContractError } from "#src/features/configuration/domain/explicit-config.js";
import { CONFIG_DIRECTORY, CONFIG_FILE_NAME } from "#src/features/configuration/domain/repository-config.js";
import type { loadConfigurationFiles } from "#src/features/configuration/infrastructure/files/configuration-files.js";
import { configurationDeclarationIssues, readConfigurationFilesWith } from "#src/features/configuration/infrastructure/files/configuration-files.js";

type Loader = typeof loadConfigurationFiles;
interface MigrationPlan {
  writes: { path: string; contents: string; expected: string | null }[];
  retained: { path: string; expected: string }[];
}
interface LayoutResult {
  apiVersion: "monoatlas.configuration-layout/v1";
  ok: boolean;
  issues: { path: string; field: string; message: string }[];
}
interface MigrationResult {
  apiVersion: "monoatlas.configuration-migration/v1";
  applied: boolean;
  writes: { path: string; kind: "create" | "update" }[];
}

function hasAnchors(node: unknown): boolean {
  if (!isNode(node)) return false;
  if (isAlias(node) || ("anchor" in node && Boolean(node.anchor))) return true;
  if (isMap(node)) return node.items.some(({ key, value }) => hasAnchors(key) || hasAnchors(value));
  if (isSeq(node)) return node.items.some(hasAnchors);
  return false;
}

function assertDirectory(root: string, relative: string, optional = false) {
  const absolute = path.join(root, relative);
  try {
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`${relative}: expected a real directory.`);
  } catch (error) {
    if (!optional || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
function assertParents(root: string) {
  assertDirectory(root, ".monoatlas");
  assertDirectory(root, CONFIG_DIRECTORY, true);
  const stat = fs.lstatSync(path.join(root, CONFIG_FILE_NAME));
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`${CONFIG_FILE_NAME}: expected a regular file.`);
}

/** Inspect declarations and verify the assembled contract, including external inputs. */
export function inspectConfigurationLayoutWith(loadConfigurationFiles: Loader, root: string): LayoutResult {
  const result = (issues: LayoutResult["issues"]): LayoutResult => ({
    apiVersion: "monoatlas.configuration-layout/v1", ok: issues.length === 0, issues,
  });
  try {
    assertParents(root);
    const configuration = loadConfigurationFiles(root, { layoutOnly: true });
    if (isArchitectureDefaultsConfig(configuration.authored)) {
      const declarationIssues = configurationDeclarationIssues(configuration.authored, configuration.files);
      const issues = [
        ...checkConfigurationLayoutV4(configuration.files, configuration.managedFiles),
        ...checkConfigurationPresentation(configuration.files, declarationIssues.length ? undefined : configuration.authored),
        ...declarationIssues,
      ];
      if (issues.length) return result(issues);
      loadConfigurationFiles(root);
      return result([]);
    }

    const entry = loadConfigurationFiles(root).files.get(CONFIG_FILE_NAME);
    if (!entry || !isMap(entry.document.contents)) throw new Error(`${CONFIG_FILE_NAME}: expected a configuration mapping.`);
    const index = entry.document.contents.items;
    return result(groups.flatMap((key) => {
      const pair = index.find((item) => isScalar(item.key) && item.key.value === key);
      if (!pair || isScalar(pair.value) && pair.value.tag === "!include") return [];
      return [{ path: CONFIG_FILE_NAME, field: key, message: `Move ${key} to a YAML fragment under .monoatlas/config/ and replace it with !include.` }];
    }));
  } catch (error) {
    return result(error instanceof ConfigurationContractError ? error.issues.map(({ path, field, message }) => ({
      path: path ?? CONFIG_FILE_NAME, field, message,
    })) : [{ path: CONFIG_FILE_NAME, field: "configuration", message: (error as Error).message }]);
  }
}

/** Preview a split while retaining existing includes, comments, and fragment content. */
function planConfigurationLayout(configuration: ReturnType<Loader>, root: string): MigrationPlan {
  const entry = configuration.files.get(CONFIG_FILE_NAME);
  if (!entry || !isMap(entry.document.contents)) throw new Error(`${CONFIG_FILE_NAME}: expected a configuration mapping.`);
  const doc = entry.document.clone();
  if (!isMap(doc.contents)) throw new Error(`${CONFIG_FILE_NAME}: expected a configuration mapping.`);
  const needsMove = doc.contents.items.some((pair) => isScalar(pair.key) && typeof pair.key.value === "string" &&
    (groups as readonly string[]).includes(pair.key.value) && !(isScalar(pair.value) && pair.value.tag === "!include"));
  if (needsMove && hasAnchors(doc.contents)) throw new Error(`${CONFIG_FILE_NAME}: anchors and aliases cannot be moved safely; expand them before migration.`);
  const retained: { path: string; expected: string }[] = [];
  const writes: { path: string; contents: string; expected: string | null }[] = [];
  let changed = false;
  for (const pair of doc.contents.items) {
    if (!isScalar(pair.key) || typeof pair.key.value !== "string" || !(groups as readonly string[]).includes(pair.key.value)) continue;
    if (isScalar(pair.value) && pair.value.tag === "!include") continue;
    const key = pair.key.value;
    changed = true;
    const fragment = doc.clone();
    fragment.contents = pair.value as typeof fragment.contents;
    fragment.comment = null;
    fragment.commentBefore = null;
    const contents = fragment.toString();
    const file = target(key);
    const absolute = path.join(root, file);
    let existing: string | null = null;
    try {
      const stat = fs.lstatSync(absolute);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`${file}: destination is not a regular file.`);
      existing = fs.readFileSync(absolute, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    if (existing !== null && existing !== contents) throw new Error(`${file}: destination already exists with different content; choose a different location or reconcile it first.`);
    if (existing === null) writes.push({ path: file, contents, expected: null });
    else retained.push({ path: file, expected: existing });
    const replacement = doc.createNode(includes(key));
    replacement.tag = "!include";
    pair.value = replacement;
  }
  const contents = doc.toString();
  if (changed) {
    writes.push({ path: CONFIG_FILE_NAME, contents, expected: entry.source });
  }
  const proposed = new Map(writes.map((write) => [write.path, write.contents]));
  for (const fragment of retained) proposed.set(fragment.path, fragment.expected);
  const reread = readConfigurationFilesWith(parseDocument, (file) => proposed.get(file) ?? configuration.files.get(file)?.source, { root });
  if (!isDeepStrictEqual(reread.parsed, configuration.parsed)) throw new Error("Configuration migration would change the resolved model.");
  return { writes, retained };
}

/** Apply only a freshly checked plan; exclusive creates protect existing fragments. */
export function migrateConfigurationLayoutWith(loadConfigurationFiles: Loader, root: string, apply = false): MigrationResult {
  assertParents(root);
  const baseline = loadConfigurationFiles(root);
  const plan = planConfigurationLayout(baseline, root);
  const writes: MigrationResult["writes"] = plan.writes.map(({ path, expected }) => ({ path, kind: expected === null ? "create" : "update" }));
  const result: MigrationResult = { apiVersion: "monoatlas.configuration-migration/v1", applied: false, writes };
  if (!apply || !writes.length) return result;
  const monoatlas = path.dirname(path.join(root, CONFIG_FILE_NAME));
  const mode = fs.statSync(path.join(root, CONFIG_FILE_NAME)).mode & 0o777;
  fs.mkdirSync(path.join(root, CONFIG_DIRECTORY), { recursive: true });
  assertParents(root);
  const created: string[] = [];
  let temporaryDirectory: string | undefined;
  try {
    for (const item of plan.retained) {
      const absolute = path.join(root, item.path);
      const stat = fs.lstatSync(absolute);
      if (!stat.isFile() || stat.isSymbolicLink() || fs.readFileSync(absolute, "utf8") !== item.expected) {
        throw new Error(`${item.path}: changed since the preview; retry the migration.`);
      }
    }
    for (const [file, entry] of baseline.files) {
      const absolute = path.join(root, file);
      const stat = fs.lstatSync(absolute);
      if (!stat.isFile() || stat.isSymbolicLink() || fs.readFileSync(absolute, "utf8") !== entry.source) {
        throw new Error(`${file}: changed since the preview; retry the migration.`);
      }
    }
    for (const write of plan.writes.filter((item) => item.expected === null)) {
      const absolute = path.join(root, write.path);
      fs.writeFileSync(absolute, write.contents, { encoding: "utf8", flag: "wx", mode });
      created.push(absolute);
    }
    const rootWrite = plan.writes.find((item) => item.path === CONFIG_FILE_NAME);
    if (rootWrite) {
      const absolute = path.join(root, CONFIG_FILE_NAME);
      const stat = fs.lstatSync(absolute);
      if (!stat.isFile() || stat.isSymbolicLink() || fs.readFileSync(absolute, "utf8") !== rootWrite.expected) {
        throw new Error(`${CONFIG_FILE_NAME}: changed since the preview; retry the migration.`);
      }
      temporaryDirectory = fs.mkdtempSync(path.join(monoatlas, ".config-migrate-"));
      const temporary = path.join(temporaryDirectory, "config.yaml");
      fs.writeFileSync(temporary, rootWrite.contents, { encoding: "utf8", flag: "wx", mode: stat.mode & 0o777 });
      fs.chmodSync(temporary, stat.mode & 0o777);
      if (fs.readFileSync(absolute, "utf8") !== rootWrite.expected) throw new Error(`${CONFIG_FILE_NAME}: changed since the preview; retry the migration.`);
      fs.renameSync(temporary, absolute);
    }
  } catch (error) {
    for (const file of created) fs.unlinkSync(file);
    throw error;
  }
  finally { if (temporaryDirectory) fs.rmSync(temporaryDirectory, { recursive: true, force: true }); }
  return { ...result, applied: true };
}
