import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import type { WorkspaceInventory, WorkspaceProject } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { parseJsonObject } from "#src/features/analysis/infrastructure/json/json-object.js";
import { resolveConsumerTypeScript } from "#src/features/analysis/infrastructure/typescript/consumer-compiler.js";
import type { ConsumerCompiler } from "#src/features/analysis/infrastructure/typescript/consumer-compiler.types.js";
import { CONSUMER_TYPESCRIPT_VERSION } from "#src/features/architecture/primitives.js";
import { runtimeFiles, toolchainPath, unresolvedProvider } from "#src/features/repository/workspace.js";

interface CompilerIdentity {
  manifest: string;
  version: string;
  status: "available";
  compatible: true;
  contentFingerprint: string;
  runtimeDependencies: { coverage: string; packages: { name: string; version: string; manifest: string; contentFingerprint: string; files: string[] }[]; errors: never[]; limitations: never[] };
}

function describeTypeScript({ root, workspaceId, project, resolvedFrom, compilers, packageCache }: { root: string; workspaceId: string; project: string; resolvedFrom: string; compilers: Map<string, ConsumerCompiler>; packageCache: Map<string, CompilerIdentity> }) {
  const base = { workspaceId, name: "typescript", project, resolvedFrom: toolchainPath(root, resolvedFrom),
    requiredRange: CONSUMER_TYPESCRIPT_VERSION };
  try {
    const compiler = resolveConsumerTypeScript(root, path.dirname(resolvedFrom), compilers);
    const { manifest, wrapper, platformManifest, binary, version } = compiler;
    let identity = packageCache.get(manifest);
    if (!identity) {
      const nativeRoot = path.dirname(platformManifest);
      const nativeFiles = [platformManifest, binary, ...runtimeFiles(nativeRoot)];
      const describePackage = (manifestPath: string, files: string[]) => {
        const directory = path.dirname(manifestPath);
        const hash = createHash("sha256");
        const relativeFiles = [...new Set(files)].sort().map((file) => {
          const relative = toolchainPath(directory, file);
          hash.update(relative).update("\0").update(fs.readFileSync(file)).update("\0");
          return relative;
        });
        const { name } = parseJsonObject(fs.readFileSync(manifestPath, "utf8"));
        if (typeof name !== "string") throw new Error(`Missing package name in ${manifestPath}.`);
        return { name, version,
          manifest: toolchainPath(root, manifestPath), contentFingerprint: hash.digest("hex"), files: relativeFiles };
      };
      const packages = [describePackage(manifest, [manifest, wrapper]), describePackage(platformManifest, nativeFiles)];
      identity = { manifest: toolchainPath(root, manifest), version, status: "available", compatible: true,
        contentFingerprint: createHash("sha256").update(JSON.stringify(packages)).digest("hex"),
        runtimeDependencies: { coverage: "declared-package-dependency-graph", packages, errors: [], limitations: [] } };
      packageCache.set(manifest, identity);
    }
    return { ...base, ...identity };
  } catch (error) {
    const version = error instanceof Error && "actualVersion" in error && typeof error.actualVersion === "string" ? error.actualVersion : null;
    return { ...unresolvedProvider({ ...base, message: error instanceof Error ? error.message : String(error) }), version,
      compatible: version != null && version !== CONSUMER_TYPESCRIPT_VERSION ? false : null };
  }
}

export function describeProjectCompilers({ root, projects, inventory }: { root: string; projects?: WorkspaceProject[]; inventory?: WorkspaceInventory }): (ReturnType<typeof describeTypeScript> | ReturnType<typeof unresolvedProvider>)[] {
  const providers = [];
  const compilers = new Map<string, ConsumerCompiler>();
  const compilerIdentities = new Map<string, CompilerIdentity>();
  for (const project of projects ?? []) {
    const projectPath = typeof project.path === "string" ? project.path : null;
    const workspaceId = typeof project.workspaceId === "string" ? project.workspaceId :
      inventory?.nodes?.filter((node) => typeof projectPath === "string" &&
        (node.root === "." || projectPath === node.root || projectPath.startsWith(`${node.root}/`)))
        .sort((left, right) => right.root.length - left.root.length)[0]?.id ?? "$root";
    if (!projectPath) {
      providers.push(unresolvedProvider({ workspaceId, name: "typescript", requiredRange: CONSUMER_TYPESCRIPT_VERSION,
        message: "TypeScript project has no repository-relative path." }));
      continue;
    }
    providers.push(describeTypeScript({ root, workspaceId, project: projectPath,
      resolvedFrom: path.resolve(root, projectPath), compilers, packageCache: compilerIdentities }));
  }
  return providers;
}
