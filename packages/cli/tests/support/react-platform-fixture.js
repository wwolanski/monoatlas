import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { seedRuntimeCatalog } from "@monoatlas/analyzer/architecture";
import { readRepositoryConfig } from "@monoatlas/analyzer/config";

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
  const localNodeModules = path.join(fs.existsSync(path.join(owner, "package.json")) ? owner : repositoryRoot, "node_modules");
  if (!fs.existsSync(localNodeModules)) {
    fs.symlinkSync(workspaceNodeModules, localNodeModules, process.platform === "win32" ? "junction" : "dir");
  }

  const configPath = path.join(repositoryRoot, ".monoatlas/config.yaml");
  if (fs.existsSync(configPath)) {
    const config = readRepositoryConfig(repositoryRoot).parsed;
    config.externalPackages ??= {};
    const declaration = (name, entries) => {
      const installed = JSON.parse(fs.readFileSync(path.join(workspaceNodeModules, name, "package.json"), "utf8"));
      config.externalPackages[name] ??= {
        version: installed.version,
        entries: Object.fromEntries(entries.map((entry) => [entry, { capabilities: ["browser"], kind: "runtime" }])),
      };
    };
    declaration("react", [".", "./jsx-runtime", "./jsx-dev-runtime"]);
    declaration("react-dom", ["./client"]);
    fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
  }
}
