import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";

import { isAlias, isMap, isScalar, isSeq, parseDocument, visit } from "yaml";

import { authoredFastifyDeclaration } from "#src/features/architecture/domain/fastify-config.js";
import { authorRepositoryConfiguration, hasAuthoredArchitecture, authoredConfigurationPath } from "#src/features/architecture/domain/owner-architecture-config.js";
import { readRepositoryConfiguration } from "#src/features/architecture/domain/repository-model.js";
import { CONFIG_FILE_NAME, isConfigFragmentPath } from "#src/features/configuration/domain/repository-config.js";
import { resolveOpenApiContracts } from "#src/features/configuration/infrastructure/adapters/out/openapi-contracts.js";

const includeTag = "!include";
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function valueAtPath(value, keys) {
  return keys.reduce((parent, key) => parent && Object.hasOwn(parent, key) ? parent[key] : undefined, value);
}

// YAML aliases share object identity. Each declared field must be independently editable.
function copyValue(value, ancestors = new Set()) {
  if (value === null || typeof value !== "object") return value;
  if (ancestors.has(value)) throw new Error("YAML aliases cannot form a cycle.");
  ancestors.add(value);
  const copy = Array.isArray(value) ? value.map((item) => copyValue(item, ancestors))
    : Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copyValue(item, ancestors)]));
  ancestors.delete(value);
  return copy;
}

function inspectNodes(document, value, { trackAliases = false } = {}) {
  const includes = [];
  const aliases = new Map();
  function walk(node, keys, canInclude) {
    const withinMapping = canInclude && !node?.anchor;
    if (node?.tag === includeTag) {
      if (!withinMapping || !keys.length || !isScalar(node)) {
        throw new Error(`${includeTag} must be an unanchored mapping value outside sequences.`);
      }
      const file = `.monoatlas/${node.value}`;
      if (!isConfigFragmentPath(file)) throw new Error(`${includeTag} must name a YAML file under config/: ${node.value}`);
      includes.push({ keys, file });
    }
    if (trackAliases && isAlias(node)) aliases.set(node, { anchor: node.resolve(document), value: valueAtPath(value, keys) });
    if (isMap(node)) {
      for (const pair of node.items) {
        walk(pair.key, [], false);
        walk(pair.value, [...keys, pair.key?.value], withinMapping && typeof pair.key?.value === "string");
      }
    } else if (isSeq(node)) {
      node.items.forEach((item, index) => walk(item, [...keys, index], false));
    }
  }
  walk(document.contents, [], true);
  return { includes, aliases };
}

/** Assemble the same explicit contract from one document or referenced fragments. */
export function readConfigurationFiles(readSource, { root } = {}) {
  const files = new Map();
  function read(file, keys) {
    if (files.has(file)) throw new Error(`${file}: configuration fragments may only be included once.`);
    let entry;
    try {
      const source = readSource(file);
      if (source === undefined && file === CONFIG_FILE_NAME) return undefined;
      if (source === undefined) throw new Error("included configuration file is missing.");
      const document = parseDocument(source, { customTags: [{ tag: includeTag, resolve: (value) => value }] });
      const issue = document.errors[0] ?? document.warnings[0];
      if (issue) throw new Error(`contains invalid YAML: ${issue.message}`);
      if (!document.contents && file !== CONFIG_FILE_NAME) throw new Error("configuration fragment is empty; declare its value explicitly.");
      const value = copyValue(document.toJS({ maxAliasCount: 1000 }));
      const { includes } = inspectNodes(document, value);
      entry = { source, document, keys, value, includes };
    } catch (error) {
      throw new Error(`${file}: ${error.message}`, { cause: error });
    }
    files.set(file, entry);
    const parsed = copyValue(entry.value);
    for (const { keys: localKeys, file: fragment } of entry.includes) {
      valueAtPath(parsed, localKeys.slice(0, -1))[localKeys.at(-1)] = read(fragment, [...keys, ...localKeys]);
    }
    return file === CONFIG_FILE_NAME ? parsed ?? {} : parsed;
  }
  const authored = read(CONFIG_FILE_NAME, []);
  const canonical = hasAuthoredArchitecture(authored);
  const parsed = canonical ? readRepositoryConfiguration(authored) : authored;
  if (root) resolveOpenApiContracts(parsed, root);
  return { parsed, ...(canonical ? { authored } : {}), files, ...(root ? { root } : {}) };
}

export function loadConfigurationFiles(root) {
  let realRoot;
  return readConfigurationFiles((file) => {
    try {
      if (file === CONFIG_FILE_NAME) {
        const entrypoint = path.join(root, file);
        if (!fs.statSync(entrypoint).isFile()) throw new Error("configuration path must be a regular file.");
        return fs.readFileSync(entrypoint, "utf8");
      }
      const absolute = path.join(realRoot ??= fs.realpathSync(root), file);
      if (fs.realpathSync(absolute) !== absolute) {
        throw new Error("configuration fragment path must not contain a symbolic link.");
      }
      const descriptor = fs.openSync(absolute, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK |
        (fs.constants.O_NOFOLLOW ?? 0));
      try {
        if (!fs.fstatSync(descriptor).isFile()) throw new Error("configuration path must be a regular file.");
        return fs.readFileSync(descriptor, "utf8");
      } finally {
        fs.closeSync(descriptor);
      }
    } catch (error) {
      if (error.code === "ENOENT") return undefined;
      throw new Error(`could not be read: ${error.message}`, { cause: error });
    }
  }, { root });
}

export function configurationFileForPath(configuration, keys) {
  const lookup = hasAuthoredArchitecture(configuration.authored ?? configuration.parsed)
    ? authoredConfigurationPath(keys) : keys;
  let owner = CONFIG_FILE_NAME;
  for (const [file, entry] of configuration.files) {
    if (entry.keys.every((key, index) => key === lookup[index])) owner = file;
  }
  return owner;
}

function withComments(previous, next) {
  for (const key of ["comment", "commentBefore", "spaceBefore"]) {
    if (previous?.[key] !== undefined) next[key] = previous[key];
  }
  return next;
}

function sequenceKey(item) {
  if (!record(item)) return item;
  for (const key of ["id", "owner", "path"]) {
    if (typeof item[key] === "string") return `${key}:${item[key]}`;
  }
  return JSON.stringify(item);
}

// YAML permits shadowing. Keep the first name, and retarget only the aliases
// bound to each later definition before serializing a changed document.
function makeAnchorNamesUnique(document) {
  const anchors = [];
  const aliases = [];
  visit(document, (_key, node) => {
    if (typeof node?.anchor === "string") anchors.push(node);
    if (isAlias(node)) aliases.push([node, node.resolve(document)]);
  });
  const reserved = new Set(anchors.map(({ anchor }) => anchor));
  if (reserved.size === anchors.length) return;
  const seen = new Set();
  for (const node of anchors) {
    const name = node.anchor;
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

function patchDocument(entry, target) {
  const document = entry.document.clone();
  const { aliases } = inspectNodes(document, entry.value, { trackAliases: true });
  const changed = new Set();
  function patch(node, before, after) {
    if (equal(before, after)) return node;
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
      const available = new Map();
      before.forEach((item, index) => {
        const key = sequenceKey(item);
        if (!available.has(key)) available.set(key, []);
        available.get(key).push({ node: node.items[index], item });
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

export function stripOpenApiProjection(configuration) {
  const output = copyValue(configuration);
  for (const application of Object.values(output.applications ?? {})) {
    if (!record(application) || !record(application.architecture)) continue;
    const fastify = application.architecture.fastify;
    if (record(fastify)) application.architecture.fastify = authoredFastifyDeclaration(fastify);
  }
  return output;
}

function normalizeOpenApiProjectionOrder(configuration) {
  const output = copyValue(configuration);
  for (const application of Object.values(output.applications ?? {})) {
    const fastify = application?.architecture?.fastify;
    if (!record(fastify) || !Array.isArray(fastify.openapiEvidence?.importedRoutes)) continue;
    const imported = new Set(fastify.openapiEvidence.importedRoutes.map(({ method, url, file, kind }) => JSON.stringify([method, url, file, kind])));
    const projected = fastify.routes.filter((route) => imported.has(JSON.stringify([route.method, route.url, route.file, route.kind])));
    fastify.routes = [...authoredFastifyDeclaration(fastify).routes, ...projected];
  }
  return output;
}

/** Route reviewed values to their physical files and prove the resulting contract. */
export function patchConfigurationFiles(configuration, target) {
  const canonical = hasAuthoredArchitecture(configuration.authored ?? configuration.parsed);
  const targetIsAuthored = hasAuthoredArchitecture(target);
  let targetForWrites = stripOpenApiProjection(target);
  if (canonical) targetForWrites = targetIsAuthored ? target : authorRepositoryConfiguration(targetForWrites);
  const expected = targetIsAuthored ? readRepositoryConfiguration(target) : target;
  const hasResolvedOpenApi = Object.values(expected.applications ?? {}).some((application) =>
    Array.isArray(application.architecture?.fastify?.openapiEvidence?.importedRoutes));
  if (configuration.root && !hasResolvedOpenApi) resolveOpenApiContracts(expected, configuration.root);
  const writes = [];
  for (const [file, entry] of configuration.files) {
    const value = valueAtPath(targetForWrites, entry.keys);
    if (value === undefined) continue;
    const localTarget = copyValue(value);
    for (const { keys } of entry.includes) {
      if (valueAtPath(localTarget, keys) !== undefined) {
        valueAtPath(localTarget, keys.slice(0, -1))[keys.at(-1)] = valueAtPath(entry.value, keys);
      }
    }
    if (equal(entry.value, localTarget)) continue;
    writes.push({ path: file, contents: patchDocument(entry, localTarget), expected: entry.source });
  }
  const patched = new Map(writes.map(({ path, contents }) => [path, contents]));
  const { parsed } = readConfigurationFiles((file) => patched.get(file) ?? configuration.files.get(file)?.source,
    configuration.root ? { root: configuration.root } : {});
  if (!equal(normalizeOpenApiProjectionOrder(parsed), normalizeOpenApiProjectionOrder(expected))) {
    throw new Error("Configuration update would change fields outside the selected scope.");
  }
  return writes;
}
