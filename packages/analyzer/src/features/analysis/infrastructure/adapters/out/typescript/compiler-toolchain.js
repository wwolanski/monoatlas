import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { resolveConsumerTypeScript } from "#src/features/analysis/infrastructure/adapters/out/typescript/consumer-compiler.js";
import { CONSUMER_TYPESCRIPT_VERSION } from "#src/features/architecture/domain/consumer-typescript.js";
import { runtimeFiles, toolchainPath, unresolvedProvider } from "#src/features/repository/infrastructure/adapters/out/package-toolchain.js";

function describeTypeScript({ root, workspaceId, project, resolvedFrom, compilers, packageCache }) {
  const base = { workspaceId, name: "typescript", project, resolvedFrom: toolchainPath(root, resolvedFrom),
    requiredRange: CONSUMER_TYPESCRIPT_VERSION };
  try {
    const compiler = resolveConsumerTypeScript(root, path.dirname(resolvedFrom), compilers);
    const { manifest, wrapper, platformManifest, binary, version } = compiler;
    let identity = packageCache.get(manifest);
    if (!identity) {
      const nativeRoot = path.dirname(platformManifest);
      const nativeFiles = [platformManifest, binary, ...runtimeFiles(nativeRoot)];
      const describePackage = (manifestPath, files) => {
        const directory = path.dirname(manifestPath);
        const hash = createHash("sha256");
        const relativeFiles = [...new Set(files)].sort().map((file) => {
          const relative = toolchainPath(directory, file);
          hash.update(relative).update("\0").update(fs.readFileSync(file)).update("\0");
          return relative;
        });
        return { name: JSON.parse(fs.readFileSync(manifestPath, "utf8")).name, version,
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
    return { ...unresolvedProvider({ ...base, message: error.message }), version: error.actualVersion ?? null,
      compatible: error.actualVersion != null && error.actualVersion !== CONSUMER_TYPESCRIPT_VERSION ? false : null };
  }
}

export function describeProjectCompilers({ root, projects, inventory }) {
  const providers = [];
  const compilers = new Map();
  const compilerIdentities = new Map();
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
