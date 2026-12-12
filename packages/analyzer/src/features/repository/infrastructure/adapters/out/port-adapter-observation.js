import fs from "node:fs";
import path from "node:path";

import { createPortAdapterGraph, getDeclaredPortAdapterRelations } from "#src/features/architecture/domain/port-adapter-relations.js";
import { isIgnoredPath } from "#src/features/configuration/domain/ignored-path.js";
import { observeRepositoryPath } from "#src/features/repository/infrastructure/adapters/out/inspect-path.js";
import { collectPortAdapterFacts } from "#src/features/repository/infrastructure/adapters/out/port-adapter-facts.js";
import { ruleApplicationReferences } from "#src/features/repository/infrastructure/adapters/out/rule-application-context.js";

const sourceFile = /\.[cm]?[jt]sx?$/i;
const omittedDirectories = new Set(["node_modules", ".git", "dist", "coverage", ".monoatlas", "build"]);

/** Observe supported source forms only; this does not execute user code or type checking. */
export function observePortAdapterRelations({ root, config, resolverContext, files, sources, scopePath } = {}) {
  const references = ruleApplicationReferences({ ...config, root });
  const scoped = scopePath ? references.filter((reference) => reference.nodes.some((node) =>
    node.role === "feature" && node.path === scopePath)) : references;
  const boundaries = [...new Map(scoped.flatMap((reference) => getDeclaredPortAdapterRelations(reference).boundaries)
    .map((boundary) => [`${boundary.owner}:${boundary.nodeId}:${boundary.path}`, boundary])).values()];
  const active = scoped.filter((reference) => reference.nodes.some((node) => node.nodeId === "feature.adapters-dir"));
  if (!active.length) return createPortAdapterGraph({ boundaries });
  const unknown = [];
  const collected = new Set();
  const walk = (relative) => {
    if (isIgnoredPath(relative, config.ignores)) return;
    let state;
    try { state = observeRepositoryPath(root, path.resolve(root, relative)); }
    catch (error) {
      if (error.code !== "SYMLINK_PATH") throw error;
      unknown.push({ code: "symlink-not-scanned", file: relative, reason: error.message });
      return;
    }
    if (state.kind === "file" && sourceFile.test(relative)) collected.add(relative);
    if (state.kind !== "directory") return;
    for (const entry of fs.readdirSync(path.resolve(root, relative), { withFileTypes: true })) {
      if (!omittedDirectories.has(entry.name)) walk(`${relative}/${entry.name}`);
    }
  };
  if (files) {
    for (const file of files) {
      const relative = path.isAbsolute(file) ? path.relative(root, file).split(path.sep).join("/") : file;
      if (sourceFile.test(relative) && !isIgnoredPath(relative, config.ignores)) collected.add(relative);
    }
  } else {
    for (const reference of active) {
      const feature = reference.nodes.find((node) => node.role === "feature");
      if (feature) walk(feature.path);
    }
  }
  const facts = collectPortAdapterFacts({ root, settings: { ...config, resolverContext }, references,
    files: [...collected].sort(), sources });
  if (!collected.size) unknown.push({ code: "no-source-files", reason: "No source files were observed in the active feature boundaries." });
  return createPortAdapterGraph({ ...facts, boundaries, unknown: [...facts.unknown, ...unknown],
    status: facts.status === "unknown" || unknown.length ? "unknown" : "observed" });
}
