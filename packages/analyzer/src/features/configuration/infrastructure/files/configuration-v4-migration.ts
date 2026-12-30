import fs from "node:fs";
import { isDeepStrictEqual as equal } from "node:util";

import { Document, isMap, isNode, isScalar, isSeq, parseDocument } from "yaml";

import {
  architectureDecisionCatalog, assertArchitectureDefaultsEquivalent, authoredConfigurationPath,
  hasArchitectureVersion, isArchitectureDefaultsConfig, prepareArchitectureDefaults,
} from "#src/features/architecture/index.js";
import type { ArchitectureDefaultsTransfer, AuthoredRepositoryConfigV4 } from "#src/features/architecture/index.js";
import { configurationGroupPath, configurationOwnerPath, groups, hasConfigurationPresentationOrder, orderConfigurationDocument, ownerCollections } from "#src/features/configuration/domain/configuration-layout.js";
import { CONFIG_DIRECTORY, CONFIG_FILE_NAME } from "#src/features/configuration/domain/repository-config.js";
import { listManagedFiles, patchConfigurationFilesWith, readConfigurationFilesWith } from "#src/features/configuration/infrastructure/files/configuration-files.js";
import type { loadConfigurationFiles } from "#src/features/configuration/infrastructure/files/configuration-files.js";
import {
  applyConfigurationMigration, assertNoPendingConfigurationMigration, migrationSource, recoverConfigurationMigration,
} from "#src/features/configuration/infrastructure/files/configuration-migration-transaction.js";
import type { MigrationWrite } from "#src/features/configuration/infrastructure/files/configuration-migration-transaction.types.js";

type ConfigurationFiles = ReturnType<typeof loadConfigurationFiles>;
type Keys = readonly (string | number)[];
interface Mount { readonly path: string; readonly keys: Keys }
interface Comment { readonly source: string; readonly keys: Keys; readonly text: string }
interface MigrationResult {
  readonly apiVersion: "monoatlas.configuration-migration/v2";
  readonly architectureVersion: 4;
  readonly applied: boolean;
  readonly writes: readonly { readonly path: string; readonly kind: "create" | "update" | "remove" }[];
  readonly transfers: readonly ArchitectureDefaultsTransfer[];
  readonly recovery?: "unchanged" | "rolled-back" | "complete";
}

const prefix = (ancestor: Keys, target: Keys) => ancestor.length <= target.length && ancestor.every((key, index) => key === target[index]);
const mapping = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const at = (value: unknown, keys: Keys): unknown => keys.reduce<unknown>((parent, key) =>
  (mapping(parent) || Array.isArray(parent)) && Object.hasOwn(parent, key) ? (parent as Record<string, unknown>)[key] : undefined, value);
const managed = (file: string) => ownerCollections.some((collection) => file.startsWith(`${CONFIG_DIRECTORY}/${collection}/`));

function legacyKeys(keys: Keys, input: unknown, target: AuthoredRepositoryConfigV4): Keys {
  const shaped = hasArchitectureVersion(input) ? [...keys] : authoredConfigurationPath(keys.map(String));
  const [collection, id, container, kind, choice] = shaped;
  if (collection === "applications" && typeof id === "string" && target.applications[id]?.profile.id === "react-client" &&
      container === "architecture" && typeof choice === "string" && (kind === "extensions" || kind === "decisions") &&
      architectureDecisionCatalog[kind][choice]?.scope === "feature") {
    return [...shaped.slice(0, 3), "featureDefaults", ...shaped.slice(3)];
  }
  return shaped;
}

function transferred(keys: Keys, transfers: readonly ArchitectureDefaultsTransfer[]) {
  let next = keys;
  const seen = new Set<string>();
  for (;;) {
    const identity = JSON.stringify(next);
    if (seen.has(identity)) return next;
    seen.add(identity);
    const transfer = transfers.find(({ from }) => prefix(from, next));
    if (!transfer) return next;
    next = [...transfer.to, ...next.slice(transfer.from.length)];
  }
}

function commentsOf(source: ConfigurationFiles["files"]) {
  const comments: Comment[] = [];
  for (const [file, { document, keys }] of source) {
    function add(path: Keys, value: string | null | undefined) {
      if (value) comments.push({ source: file, keys: path, text: value });
    }
    function walk(node: unknown, path: Keys) {
      if (!isNode(node)) return;
      add(path, node.commentBefore);
      add(path, node.comment);
      if (isMap(node)) for (const { key, value } of node.items) {
        if (!isScalar(key) || typeof key.value !== "string") continue;
        const child = [...path, key.value];
        add(child, key.commentBefore);
        add(child, key.comment);
        walk(value, child);
      }
      if (isSeq(node)) node.items.forEach((value, index) => walk(value, [...path, index]));
    }
    add(keys, document.commentBefore);
    walk(document.contents, keys);
    add(keys, document.comment);
  }
  return comments;
}

function proposedFiles(configuration: ConfigurationFiles, config: AuthoredRepositoryConfigV4, transfers: readonly ArchitectureDefaultsTransfer[]) {
  const mounts: Mount[] = [{ path: CONFIG_FILE_NAME, keys: [] }];
  const input = configuration.authored ?? configuration.parsed;
  const original = [...configuration.files].map(([path, { keys }]) => ({ path, keys }));
  for (const group of groups) {
    if (!Object.hasOwn(config, group)) continue;
    const ownerIndex = group === "applications" || group === "packages";
    const retained = ownerIndex ? undefined : original.find(({ keys }) => equal(keys, [group]));
    mounts.push({ path: retained?.path ?? configurationGroupPath(group), keys: [group] });
  }
  for (const collection of ownerCollections) for (const id of Object.keys(config[collection])) {
    mounts.push({ path: configurationOwnerPath(collection, id), keys: [collection, id] });
  }
  for (const { path, keys } of original) {
    const location = legacyKeys(keys, input, config);
    if (!location.length || at(config, location) === undefined || mounts.some((mount) => equal(mount.keys, location))) continue;
    const destination = transferred(location, transfers);
    if (!equal(location, destination)) continue;
    mounts.push({ path, keys: location });
  }
  const occupied = new Set<string>();
  for (const { path, keys } of mounts) {
    if (occupied.has(path.toLowerCase())) throw new Error(`${path}: migration would create a case-insensitive configuration path collision.`);
    occupied.add(path.toLowerCase());
    const existing = original.find((mount) => mount.path === path);
    if (existing && !equal(legacyKeys(existing.keys, input, config), keys)) {
      throw new Error(`${path}: already contains a different configuration fragment.`);
    }
  }
  const ordered = [...mounts].sort((a, b) => b.keys.length - a.keys.length);
  const owning = (keys: Keys, same = true) => ordered.find((mount) => prefix(mount.keys, keys) && (same || mount.keys.length < keys.length))!;
  const comments = new Map<string, (Comment & { changed: boolean })[]>();
  for (const note of commentsOf(configuration.files)) {
    const legacy = legacyKeys(note.keys, input, config);
    let keys = transferred(legacy, transfers);
    while (keys.length && at(config, keys) === undefined) keys = keys.slice(0, -1);
    const file = owning(keys);
    const list = comments.get(file.path) ?? [];
    list.push({ ...note, keys: keys.slice(file.keys.length), changed: note.source !== file.path || !equal(keys, note.keys) });
    comments.set(file.path, list);
  }
  const proposed = new Map<string, string>();
  for (const mount of mounts) {
    const value = orderConfigurationDocument(structuredClone(at(config, mount.keys)), mount.keys);
    const local = new Document(value);
    const includes = mounts.filter((other) => other.keys.length && owning(other.keys, false).path === mount.path).map(({ path, keys }) => ({
      file: path, keys: keys.slice(mount.keys.length),
    }));
    for (const { file, keys } of includes) {
      const node = local.createNode(file.slice(".monoatlas/".length));
      node.tag = "!include";
      local.setIn(keys, node);
    }
    const original = configuration.files.get(mount.path);
    const notes = comments.get(mount.path) ?? [];
    if (original && equal(original.value, local.toJS()) && equal(original.includes, includes) &&
        hasConfigurationPresentationOrder(original.value, mount.keys) && !notes.some(({ changed }) => changed)) {
      proposed.set(mount.path, original.source);
      continue;
    }
    for (const { keys, text } of notes) {
      const node = keys.length ? local.getIn(keys, true) : local.contents;
      if (isNode(node)) node.commentBefore = [node.commentBefore, text].filter(Boolean).join("\n");
      else local.commentBefore = [local.commentBefore, text].filter(Boolean).join("\n");
    }
    proposed.set(mount.path, local.toString());
  }
  return proposed;
}

function migrationPlan(root: string, configuration: ConfigurationFiles, load: typeof loadConfigurationFiles) {
  const input = configuration.authored ?? configuration.parsed;
  const { config, transfers } = prepareArchitectureDefaults(input);
  if (isArchitectureDefaultsConfig(input)) {
    const read = readConfigurationFilesWith.bind(undefined, parseDocument);
    return { config, input, transfers, writes: patchConfigurationFilesWith(read, load(root), config, "layout") };
  }
  const planned = proposedFiles(configuration, config, transfers);
  const writes: MigrationWrite[] = [];
  for (const [file, contents] of planned) {
    const prior = configuration.files.get(file)?.source;
    if (prior === undefined && migrationSource(root, file) !== null) {
      throw new Error(`${file}: destination already exists outside the loaded configuration; preserve it and resolve the collision.`);
    }
    if (prior !== contents) writes.push({ path: file, expected: prior ?? null, contents });
  }
  for (const [file, original] of configuration.files) {
    if (!planned.has(file)) writes.push({ path: file, expected: original.source, contents: null });
  }
  const removals = new Set(writes.filter(({ contents }) => contents === null).map(({ path }) => path));
  const files = listManagedFiles(fs, root).filter((file) => !removals.has(file));
  for (const file of planned.keys()) if (managed(file) && !files.includes(file)) files.push(file);
  const assembled = readConfigurationFilesWith(parseDocument, (file) => planned.get(file), { root, managedFiles: () => files });
  if (!equal(assembled.authored, config)) throw new Error("Migration would alter the planned authored declaration.");
  assertArchitectureDefaultsEquivalent(input, assembled.authored);
  // New documents are available before indices and the entrypoint switch.
  // Obsolete documents stay in place until the new graph is mounted.
  const rank = ({ path, contents, expected }: MigrationWrite) =>
    contents === null ? 3 : path === CONFIG_FILE_NAME ? 2 : expected === null ? 0 : 1;
  return { config, input, transfers, writes: writes.sort((a, b) => rank(a) - rank(b)) };
}

export function migrateConfigurationV4With(load: typeof loadConfigurationFiles, root: string,
  { apply, recover }: { apply?: boolean; recover?: boolean } = {}): MigrationResult {
  const result = { apiVersion: "monoatlas.configuration-migration/v2", architectureVersion: 4, applied: false, writes: [], transfers: [] } as const;
  if (recover) return { ...result, recovery: recoverConfigurationMigration(root) };
  assertNoPendingConfigurationMigration(root);
  const baseline = load(root, { layoutOnly: true });
  const plan = migrationPlan(root, baseline, load);
  const writes = plan.writes.map(({ path, expected, contents }) => ({
    path, kind: contents === null ? "remove" as const : expected === null ? "create" as const : "update" as const,
  }));
  if (apply && writes.length) {
    applyConfigurationMigration(root, plan.writes, new Map([...baseline.files].map(([file, { source }]) => [file, source])), () => {
      const reread = load(root);
      if (!equal(reread.authored, plan.config)) throw new Error("Migrated configuration differs from the reviewed declaration.");
      assertArchitectureDefaultsEquivalent(plan.input, reread.authored);
    });
  }
  return { ...result, writes, applied: Boolean(apply && writes.length), transfers: plan.transfers };
}
