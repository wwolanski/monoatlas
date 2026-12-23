import fs from "node:fs";
import path from "node:path";

import { createPortAdapterGraph, getDeclaredPortAdapterRelations } from "#src/features/architecture/index.js";
import { isIgnoredPath } from "#src/features/configuration/index.js";
import type { ResolverContext } from "#src/features/repository/application/ports/in/types/module-resolution-settings-port.js";
import type { SemanticPortTypes } from "#src/features/repository/application/ports/in/types/semantic-port-observation-port.js";
import { observeRepositoryPath } from "#src/features/repository/infrastructure/observation/inspect-path.js";
import { observeRepositorySelection } from "#src/features/repository/infrastructure/observation/path-selection.js";
import type { CollectorOptions } from "#src/features/repository/infrastructure/observation/port-adapter/collector.types.js";
import type { collectPortAdapterFacts } from "#src/features/repository/infrastructure/observation/port-adapter-facts.js";
import { ruleApplicationReferences } from "#src/features/repository/infrastructure/observation/rule-application-context.js";

interface Options {
  root: string;
  config: Parameters<typeof ruleApplicationReferences>[0] & { ignores: readonly string[]; respectGitignore?: boolean };
  resolverContext?: ResolverContext;
  files?: readonly string[];
  sources?: ReadonlyMap<string, string>;
  scopePath?: string;
  semanticPortTypes?: SemanticPortTypes;
  resolveTypeSpecifier?: CollectorOptions["resolveTypeSpecifier"];
}

const sourceFile = /\.[cm]?[jt]sx?$/i;
const omittedDirectories = new Set(["node_modules", ".git", "dist", "coverage", ".monoatlas", "build"]);

/** Observe supported source forms only; this does not execute user code or type checking. */
export function observePortAdapterRelationsWith(useCollectPortAdapterFacts: typeof collectPortAdapterFacts, { root, config, resolverContext, files, sources, scopePath, semanticPortTypes, resolveTypeSpecifier }: Options): ReturnType<typeof createPortAdapterGraph> {
  const references = ruleApplicationReferences({ ...config, root });
  const scoped = scopePath ? references.filter((reference) => reference.nodes.some((node) =>
    node.role === "feature" && node.path === scopePath)) : references;
  const boundaries = [...new Map(scoped.flatMap((reference) => getDeclaredPortAdapterRelations(reference).boundaries)
    .map((boundary) => [`${boundary.owner}:${boundary.nodeId}:${boundary.path}`, boundary])).values()];
  const active = scoped.filter((reference) => reference.nodes.some((node) => node.nodeId === "feature.adapters-dir"));
  if (!active.length) return createPortAdapterGraph({ boundaries });
  let selection: ReturnType<typeof observeRepositorySelection> | undefined;
  const unknown: {code: string; file?: string; reason: string}[] = [];
  const collected = new Set<string>();
  const walk = (relative: string) => {
    if (isIgnoredPath(relative, config.ignores)) return;
    selection ??= observeRepositorySelection(root, { respectGitignore: config.respectGitignore, ignores: config.ignores });
    let state;
    try { state = observeRepositoryPath(root, path.resolve(root, relative)); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "SYMLINK_PATH") throw error;
      unknown.push({ code: "symlink-not-scanned", file: relative, reason: error instanceof Error ? error.message : String(error) });
      return;
    }
    if (state.kind === "file" && sourceFile.test(relative) && selection.classify(relative).visible) collected.add(relative);
    if (state.kind !== "directory" || !selection.mayTraverse(relative)) return;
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
  const facts = useCollectPortAdapterFacts({ root, settings: { ...config, resolverContext }, semanticPortTypes, references,
    files: [...collected].sort(), sources, resolveTypeSpecifier });
  if (!collected.size) unknown.push({ code: "no-source-files", reason: "No source files were observed in the active feature boundaries." });
  return createPortAdapterGraph({ ...facts, boundaries, unknown: [...facts.unknown, ...unknown],
    status: facts.status === "unknown" || unknown.length ? "unknown" : "observed" });
}
