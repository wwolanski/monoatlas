import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { seedRuntimeCatalog } from "@repoatlas/analyzer/architecture";

const workspaceNodeModules = fileURLToPath(new URL("../../../../node_modules", import.meta.url));
const reactDependencies = seedRuntimeCatalog["react-vite"].dependencies;

/** Give a temporary repository the declared and installed React platform used by CLI checks. */
export function prepareReactPlatformFixture(root, sourcePath = "src") {
  const repositoryRoot = path.resolve(root);
  let owner = path.resolve(repositoryRoot, sourcePath);
  while (owner !== repositoryRoot && !fs.existsSync(path.join(owner, "package.json"))) owner = path.dirname(owner);
  const manifestPath = path.join(fs.existsSync(path.join(owner, "package.json")) ? owner : repositoryRoot, "package.json");
  const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : {};
  manifest.dependencies ??= {};
  for (const [name, version] of Object.entries(reactDependencies)) manifest.dependencies[name] ??= version;
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  if (!fs.existsSync(workspaceNodeModules)) throw new Error("Workspace dependencies are not installed.");
  const localNodeModules = path.join(root, "node_modules");
  if (!fs.existsSync(localNodeModules)) {
    fs.symlinkSync(workspaceNodeModules, localNodeModules, process.platform === "win32" ? "junction" : "dir");
  }
}
