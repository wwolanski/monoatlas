import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";

import { type Alias, type Document, type Node, isNode, isAlias, isMap, isScalar, isSeq, parseDocument, visit } from "yaml";

import { authoredFastifyDeclaration } from "#src/features/architecture/contracts.js";
import type { RepositoryModelConfig, authoredConfigurationPath } from "#src/features/architecture/index.js";
import {
  authorRepositoryConfiguration, hasAuthoredArchitecture,
  readRepositoryConfiguration,
} from "#src/features/architecture/index.js";
import { CONFIG_FILE_NAME, isConfigFragmentPath } from "#src/features/configuration/domain/repository-config.js";
import { resolveOpenApiContracts } from "#src/features/configuration/infrastructure/files/openapi-contracts.js";

const includeTag = "!include";
type Mapping = Record<string, unknown>;
const isList: (value: unknown) => value is unknown[] = Array.isArray;
type Keys = (string | number)[];
interface Include { keys: Keys; file: string }
interface ConfigurationEntry {
  source: string;
  document: Document;
  keys: Keys;
  value: unknown;
  includes: Include[];
}
interface ConfigurationFiles {
  parsed: unknown;
  authored?: unknown;
  files: Map<string, ConfigurationEntry>;
  root?: string;
}
const record = (value: unknown): value is Mapping => value !== null && typeof value === "object" && !Array.isArray(value);

function valueAtPath(value: unknown, keys: Keys): unknown {
  return keys.reduce<unknown>((parent, key) =>
    (record(parent) || Array.isArray(parent)) && Object.hasOwn(parent, key) ? (parent as Mapping)[key] : undefined, value);
}

function setIncludedValue(value: unknown, keys: Keys, target: unknown) {
  const parent = valueAtPath(value, keys.slice(0, -1));
  const key = keys.at(-1);
  if (!record(parent) || key === undefined) throw new Error("Expected a mapping for included configuration.");
  parent[key] = target;
}

// YAML aliases share object identity. Each declared field must be independently editable.
function copyValue(value: unknown, ancestors = new Set<object>()): unknown {
  if (value === null || typeof value !== "object") return value;
  if (ancestors.has(value)) throw new Error("YAML aliases cannot form a cycle.");
  ancestors.add(value);
  const copy = Array.isArray(value) ? value.map((item) => copyValue(item, ancestors))
    : Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copyValue(item, ancestors)]));
  ancestors.delete(value);
  return copy;
}

function inspectNodes(document: Document, value: unknown, { trackAliases = false } = {}) {
  const includes: Include[] = [];
  const aliases = new Map<Alias, { anchor: Node | undefined; value: unknown }>();
  function walk(node: unknown, keys: Keys, canInclude: boolean) {
    if (!isNode(node)) return;
    const withinMapping = canInclude && !("anchor" in node && node.anchor);
    if (node?.tag === includeTag) {
      if (!withinMapping || !keys.length || !isScalar(node)) {
        throw new Error(`${includeTag} must be an unanchored mapping value outside sequences.`);
      }
      const file = `.monoatlas/${String(node.value)}`;
      if (!isConfigFragmentPath(file)) throw new Error(`${includeTag} must name a YAML file under config/: ${String(node.value)}`);
      includes.push({ keys, file });
    }
    if (trackAliases && isAlias(node)) aliases.set(node, { anchor: node.resolve(document), value: valueAtPath(value, keys) });
    if (isMap(node)) {
      for (const pair of node.items) {
        walk(pair.key, [], false);
        const key = isScalar(pair.key) ? pair.key.value : undefined;
        walk(pair.value, [...keys, String(key)], withinMapping && typeof key === "string");
      }
    } else if (isSeq(node)) {
      node.items.forEach((item, index) => walk(item, [...keys, index], false));
    }
  }
  walk(document.contents, [], true);
  return { includes, aliases };
}

/** Assemble the same explicit contract from one document or referenced fragments. */
export function readConfigurationFilesWith(parseYaml: typeof parseDocument, readSource: (file: string) => string | undefined,
  { root }: { root?: string } = {}): ConfigurationFiles {
  const files = new Map<string, ConfigurationEntry>();
  function read(file: string, keys: Keys): unknown {
    if (files.has(file)) throw new Error(`${file}: configuration fragments may only be included once.`);
    let entry;
    try {
      const source = readSource(file);
      if (source === undefined && file === CONFIG_FILE_NAME) return undefined;
      if (source === undefined) throw new Error("included configuration file is missing.");
      const document = parseYaml(source, { customTags: [{ tag: includeTag, resolve: (value: string) => value }] });
      const issue = document.errors[0] ?? document.warnings[0];
      if (issue) throw new Error(`contains invalid YAML: ${issue.message}`);
      if (!document.contents && file !== CONFIG_FILE_NAME) throw new Error("configuration fragment is empty; declare its value explicitly.");
      const value = copyValue(document.toJS({ maxAliasCount: 1000 }));
      const { includes } = inspectNodes(document, value);
      entry = { source, document, keys, value, includes };
    } catch (error) {
      throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
    files.set(file, entry);
    const parsed = copyValue(entry.value);
    for (const { keys: localKeys, file: fragment } of entry.includes) {
      setIncludedValue(parsed, localKeys, read(fragment, [...keys, ...localKeys]));
    }
    return file === CONFIG_FILE_NAME ? parsed ?? {} : parsed;
  }
  const authored = read(CONFIG_FILE_NAME, []);
  const canonical = hasAuthoredArchitecture(authored);
  const parsed = canonical ? readRepositoryConfiguration(authored) : authored;
  if (root) resolveOpenApiContracts(parsed, root);
  return { parsed, ...(canonical ? { authored } : {}), files, ...(root ? { root } : {}) };
}

const readConfigurationFiles = readConfigurationFilesWith.bind(undefined, parseDocument);

export function loadConfigurationFilesWith(filesystem: typeof fs, root: string): ConfigurationFiles {
  let realRoot: string | undefined;
  return readConfigurationFiles((file) => {
    try {
      if (file === CONFIG_FILE_NAME) {
        const entrypoint = path.join(root, file);
        if (!filesystem.statSync(entrypoint).isFile()) throw new Error("configuration path must be a regular file.");
        return filesystem.readFileSync(entrypoint, "utf8");
      }
      const absolute = path.join(realRoot ??= filesystem.realpathSync(root), file);
      if (filesystem.realpathSync(absolute) !== absolute) {
        throw new Error("configuration fragment path must not contain a symbolic link.");
      }
      const descriptor = filesystem.openSync(absolute, filesystem.constants.O_RDONLY | filesystem.constants.O_NONBLOCK |
        (filesystem.constants.O_NOFOLLOW ?? 0));
      try {
        if (!filesystem.fstatSync(descriptor).isFile()) throw new Error("configuration path must be a regular file.");
        return filesystem.readFileSync(descriptor, "utf8");
      } finally {
        filesystem.closeSync(descriptor);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw new Error(`could not be read: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  }, { root });
}

export const loadConfigurationFiles = loadConfigurationFilesWith.bind(undefined, fs);

export function configurationFileForPathWith(useAuthoredConfigurationPath: typeof authoredConfigurationPath, configuration: ConfigurationFiles, keys: readonly string[]): string {
  const lookup = hasAuthoredArchitecture(configuration.authored ?? configuration.parsed)
    ? useAuthoredConfigurationPath(keys) : keys;
  let owner: string = CONFIG_FILE_NAME;
  for (const [file, entry] of configuration.files) {
    if (entry.keys.every((key, index) => key === lookup[index])) owner = file;
  }
  return owner;
}

function withComments(previous: unknown, next: Node) {
  if (!isNode(previous)) return next;
  if (previous.comment !== undefined) next.comment = previous.comment;
  if (previous.commentBefore !== undefined) next.commentBefore = previous.commentBefore;
  if (previous.spaceBefore !== undefined) next.spaceBefore = previous.spaceBefore;
  return next;
}

function sequenceKey(item: unknown) {
  if (!record(item)) return item;
  for (const key of ["id", "owner", "path"]) {
    if (typeof item[key] === "string") return `${key}:${item[key]}`;
  }
  return JSON.stringify(item);
}

// YAML permits shadowing. Keep the first name, and retarget only the aliases
// bound to each later definition before serializing a changed document.
function makeAnchorNamesUnique(document: Document) {
  const anchors: { anchor?: string }[] = [];
  const aliases: [Alias, ReturnType<Alias["resolve"]>][] = [];
  visit(document, (_key, node) => {
    if (isNode(node) && "anchor" in node && typeof node.anchor === "string") anchors.push(node);
    if (isAlias(node)) aliases.push([node, node.resolve(document)]);
  });
  const reserved = new Set(anchors.map(({ anchor }) => anchor));
  if (reserved.size === anchors.length) return;
  const seen = new Set();
  for (const node of anchors) {
    const name = node.anchor;
    if (name === undefined) continue;
    if (seen.has(name)) {
      let suffix = 2;
      while (reserved.has(`${name}-${suffix}`)) suffix++;
      node.anchor = `${name}-${suffix}`;
      reserved.add(node.anchor);
    }
    seen.add(name);
  }
  for (const [alias, target] of aliases) if (typeof target?.anchor === "string") alias.source = target.anchor;
}

function patchDocument(entry: ConfigurationEntry, target: unknown) {
  const document = entry.document.clone();
  const { aliases } = inspectNodes(document, entry.value, { trackAliases: true });
  const changed = new Set<unknown>();
  function patch(node: unknown, before: unknown, after: unknown): Node | null {
    if (equal(before, after) && (node === null || isNode(node))) return node;
    changed.add(node);
    if (isMap(node) && record(before) && record(after)) {
      for (const key of Object.keys(before)) {
        if (!Object.hasOwn(after, key)) node.delete(key);
      }
      for (const [key, value] of Object.entries(after)) {
        if (!equal(before[key], value)) node.set(key, patch(node.get(key, true), before[key], value));
      }
      return node;
    }
    if (isSeq(node) && Array.isArray(before) && Array.isArray(after)) {
      const available = new Map<unknown, { node: unknown; item: unknown }[]>();
      before.forEach((item, index) => {
        const key = sequenceKey(item);
        const items = available.get(key) ?? [];
        items.push({ node: node.items[index], item });
        available.set(key, items);
      });
      node.items = after.map((item) => {
        const previous = available.get(sequenceKey(item))?.shift();
        return patch(previous?.node, previous?.item, item);
      });
      return node;
    }
    if (isScalar(node) && !node.tag && (after === null || typeof after !== "object")) {
      node.value = after;
      return node;
    }
    return withComments(node, document.createNode(after));
  }
  document.contents = patch(document.contents, entry.value, target);
  // A sibling still using a changed or removed anchor keeps its original value.
  visit(document, {
    Alias(_key, node) {
      const previous = aliases.get(node);
      if (previous && (changed.has(previous.anchor) || node.resolve(document) !== previous.anchor)) {
        return withComments(node, document.createNode(previous.value));
      }
    },
  });
  makeAnchorNamesUnique(document);
  return document.toString();
}

function* applicationArchitectures(configuration: unknown) {
  if (!record(configuration) || !record(configuration.applications)) return;
  for (const application of Object.values(configuration.applications)) {
    if (record(application) && record(application.architecture)) yield application.architecture;
  }
}

export function hasOpenApiProjection(configuration: unknown, requireRoutes = false): boolean {
  for (const { fastify } of applicationArchitectures(configuration)) {
    if (record(fastify) && record(fastify.openapiEvidence) &&
      (!requireRoutes || isList(fastify.openapiEvidence.importedRoutes))) return true;
  }
  return false;
}

export function stripOpenApiProjection<T>(configuration: T): T {
  const output = copyValue(configuration);
  for (const architecture of applicationArchitectures(output)) {
    if (record(architecture.fastify)) architecture.fastify = authoredFastifyDeclaration(architecture.fastify);
  }
  return output as T;
}

function normalizeOpenApiProjectionOrder(configuration: unknown) {
  const output = copyValue(configuration);
  for (const { fastify } of applicationArchitectures(output)) {
    if (!record(fastify) || !record(fastify.openapiEvidence) || !isList(fastify.openapiEvidence.importedRoutes)) continue;
    const identity = (route: unknown) => {
      if (!record(route)) throw new Error("Expected a route mapping.");
      return JSON.stringify([route.method, route.url, route.file, route.kind]);
    };
    const imported = new Set(fastify.openapiEvidence.importedRoutes.map(identity));
    if (!isList(fastify.routes)) throw new Error("Expected projected routes.");
    const projected = fastify.routes.filter((route) => imported.has(identity(route)));
    const manual = authoredFastifyDeclaration(fastify).routes;
    if (!isList(manual)) throw new Error("Expected authored routes.");
    fastify.routes = [...manual, ...projected];
  }
  return output;
}

/** Route reviewed values to their physical files and prove the resulting contract. */
export function patchConfigurationFilesWith(useReadConfigurationFiles: typeof readConfigurationFiles, configuration: ConfigurationFiles, target: unknown, scope?: "testingSystem"): { path: string; contents: string; expected: string }[] {
  const canonical = hasAuthoredArchitecture(configuration.authored ?? configuration.parsed);
  const targetIsAuthored = hasAuthoredArchitecture(target);
  let targetForWrites = stripOpenApiProjection(target);
  if (scope === "testingSystem" && hasAuthoredArchitecture(configuration.authored) && record(target)) {
    targetForWrites = { ...configuration.authored, testingSystem: target.testingSystem };
  } else if (canonical) targetForWrites = authorRepositoryConfiguration(targetIsAuthored ? target : targetForWrites as RepositoryModelConfig);
  const expected = targetIsAuthored ? readRepositoryConfiguration(target) : target;
  const hasResolvedOpenApi = hasOpenApiProjection(expected, true);
  if (configuration.root && !hasResolvedOpenApi) resolveOpenApiContracts(expected, configuration.root);
  const writes = [];
  for (const [file, entry] of configuration.files) {
    const value = valueAtPath(targetForWrites, entry.keys);
    if (value === undefined) continue;
    const localTarget = copyValue(value);
    for (const { keys } of entry.includes) {
      if (valueAtPath(localTarget, keys) !== undefined) {
        setIncludedValue(localTarget, keys, valueAtPath(entry.value, keys));
      }
    }
    if (equal(entry.value, localTarget)) continue;
    writes.push({ path: file, contents: patchDocument(entry, localTarget), expected: entry.source });
  }
  const patched = new Map(writes.map(({ path, contents }) => [path, contents]));
  const { parsed } = useReadConfigurationFiles((file) => patched.get(file) ?? configuration.files.get(file)?.source,
    configuration.root ? { root: configuration.root } : {});
  if (!equal(normalizeOpenApiProjectionOrder(parsed), normalizeOpenApiProjectionOrder(expected))) {
    throw new Error("Configuration update would change fields outside the selected scope.");
  }
  return writes;
}
