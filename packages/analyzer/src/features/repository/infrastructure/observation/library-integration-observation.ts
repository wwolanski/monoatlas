import fs from "node:fs";
import path from "node:path";

import {
  createReferenceArchitecture, libraryIntegrationCatalog, type PortableScope, resolveLibraryIntegrations,
} from "#src/features/architecture/index.js";
import { observeRepositorySelection } from "#src/features/repository/infrastructure/observation/path-selection.js";

type ReferenceOptions = NonNullable<Parameters<typeof createReferenceArchitecture>[0]>;
interface IntegrationOptions {
  root: string;
  respectGitignore?: boolean;
  ignores?: readonly string[];
  architecture?: ReferenceOptions["architecture"];
  portableScopes?: readonly PortableScope[];
  paths: NonNullable<ReferenceOptions["paths"]>;
  catalog?: typeof libraryIntegrationCatalog;
}

const nodeSettings = (nodes: ReturnType<typeof createReferenceArchitecture>["nodes"]) => nodes.map(({ nodeId, path, role, module, kind, open, allowFiles }) =>
  ({ nodeId, path, role, module: module ?? null, kind, open, allowFiles }));

interface IntegrationObservation {
  integration: (typeof libraryIntegrationCatalog.integrations)[string] & { id: string };
  features: Record<string, { active: boolean; value: string; nodes: ReturnType<typeof nodeSettings> }>;
  activeFeatures: string[];
  repositoryActive: boolean;
  repositoryNodes: ReturnType<typeof nodeSettings>;
}

/** Observe repository feature directories and project their active integrations. */
export function repositoryLibraryIntegrationsWith(filesystem: typeof fs, { root, architecture, paths = {}, portableScopes, respectGitignore, ignores, catalog = libraryIntegrationCatalog }: IntegrationOptions): IntegrationObservation[] {
  if (portableScopes) {
    return Object.entries(catalog.integrations).filter(([, definition]) => definition.scope === "feature").map(([id, definition]) => {
      const features = Object.fromEntries(portableScopes.map(({ root: key, reference, portable }) => {
        const value = portable?.decisions[definition.decision] ?? "none";
        return [key, { active: value === definition.value, value, nodes: nodeSettings(reference?.nodes ?? []) }];
      }));
      return {
        integration: structuredClone({ ...definition, id }), features,
        activeFeatures: Object.keys(features).filter((key) => features[key].active),
        repositoryActive: false, repositoryNodes: [],
      };
    });
  }
  if (!architecture || typeof paths.features !== "string") return [];
  const names = new Set(Object.keys(architecture.features ?? {}));
  const selection = observeRepositorySelection(root, { respectGitignore, ignores });
  try {
    for (const entry of filesystem.readdirSync(path.resolve(root, paths.features), { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.name.startsWith(".") && selection.mayTraverse(path.posix.join(paths.features, entry.name))) names.add(entry.name);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" && (error as NodeJS.ErrnoException).code !== "ENOTDIR") throw error;
  }
  const references = new Map<string, ReturnType<typeof createReferenceArchitecture>>();
  for (const name of [...names].sort()) {
    try {
      references.set(name, createReferenceArchitecture({ architecture, paths, featureName: name }));
    } catch (error) {
      if (Object.hasOwn(architecture.features ?? {}, name)) throw error;
      // Invalid inventoried names are diagnosed by the structural checker.
    }
  }
  const fallback = references.values().next().value ?? createReferenceArchitecture({ architecture, paths, featureName: "reference" });
  const repositoryNodes = nodeSettings(fallback.nodes.filter((node) => node.owner === "repository"));
  const selections = new Map([...references].map(([name, reference]) =>
    [name, new Set(resolveLibraryIntegrations(reference, { catalog }).map((entry) => entry.id))]));
  return Object.entries(catalog.integrations).map(([id, definition]) => {
    const features = Object.fromEntries([...references].map(([name, reference]) => [name, {
      active: definition.scope === "feature" && selections.get(name)!.has(id),
      value: reference.decisionRecord.find((record) => record.id === definition.decision)?.value ?? "none",
      nodes: nodeSettings(reference.nodes),
    }]));
    return {
      integration: structuredClone({ ...definition, id }),
      features,
      activeFeatures: [...references.keys()].filter((name) => features[name].active),
      repositoryActive: definition.scope === "repository" &&
        resolveLibraryIntegrations(fallback, { catalog }).some((entry) => entry.id === id),
      repositoryNodes: structuredClone(repositoryNodes),
    };
  });
}

export const repositoryLibraryIntegrations = repositoryLibraryIntegrationsWith.bind(undefined, fs);
