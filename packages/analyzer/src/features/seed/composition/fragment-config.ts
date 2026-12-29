import { hasAuthoredArchitecture } from "#src/features/architecture/index.js";
import type { AuthoredRepositoryConfig } from "#src/features/architecture/index.js";
import { canonicalJson, seedContentFingerprint, seedDataFingerprint } from "#src/features/architecture/primitives.js";
import { renderConfigurationLayout } from "#src/features/configuration/index.js";

type SeedEntry = {
  path: string; kind: string; nodeId?: string; content?: string; contentFingerprint?: string;
  contentKind?: string; role?: string;
};
const directory = ".monoatlas/config";
const index = ".monoatlas/config.yaml";

/** Keep owner composition independent of the file layout. Only the complete project is split. */
export function fragmentSeedConfiguration<T extends { entries: readonly SeedEntry[]; fingerprint: string; config?: AuthoredRepositoryConfig }>(
  project: T,
): T & { readonly config: AuthoredRepositoryConfig } {
  if (new Set(project.entries.map(({ path }) => path)).size !== project.entries.length) {
    throw new Error("Seed contains duplicate paths before configuration finalization.");
  }
  const source = project.entries.find((entry) => entry.path === index && entry.kind === "file");
  if (!source?.content) throw new Error("The generated project has no repository configuration.");
  // Split the canonical serialized document. The in-memory model retains its
  // authoring order for editors, which can differ after a design round trip.
  const persisted: unknown = JSON.parse(source.content);
  if (!hasAuthoredArchitecture(persisted)) throw new TypeError("Expected the complete authored repository configuration.");
  const config = project.config ?? persisted;
  if (project.config && canonicalJson(config) !== canonicalJson(persisted)) {
    throw new Error("The generated configuration differs from the authored project.");
  }
  if (project.entries.some((entry) => entry.path === directory || entry.path.startsWith(directory + "/"))) {
    throw new Error("Seed already contains configuration fragment paths.");
  }
  const entries = project.entries.filter((entry) => entry.path !== index);
  const files = renderConfigurationLayout(persisted);
  for (const [file, content] of Object.entries(files)) {
    const nodeId = source.nodeId && file !== index ? `${source.nodeId}.fragment.${file.slice(directory.length + 1)}` : source.nodeId;
    entries.push({ ...source, path: file, content, contentFingerprint: seedContentFingerprint(content), ...(nodeId ? { nodeId } : {}) });
  }
  const metadata = { ...source };
  delete metadata.content;
  delete metadata.contentFingerprint;
  entries.push({ ...metadata, kind: "directory", path: directory,
    ...(source.contentKind ? { contentKind: "structural", role: "directory" } : {}),
    ...(source.nodeId ? { nodeId: `${source.nodeId}.fragments` } : {}) });
  entries.sort((a, b) => a.path.split("/").length - b.path.split("/").length || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { ...project, config, entries, fingerprint: seedDataFingerprint(entries) };
}
