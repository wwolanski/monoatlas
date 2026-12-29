import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { seedRuntimeCatalog } from "@monoatlas/analyzer/architecture";
import { readRepositoryConfig } from "@monoatlas/analyzer/config";

import { isRecord } from "#cli/presentation/json-view.js";

function object(value: unknown): Record<string, unknown> {
  if (!isRecord(value) || Array.isArray(value)) throw new Error("Expected an object in React platform fixture");
  return value;
}

const workspaceNodeModules = fileURLToPath(new URL("../../../../node_modules", import.meta.url));
const reactDependencies = seedRuntimeCatalog["react-vite"].dependencies;

/** Give a temporary repository the declared and installed React platform used by CLI checks. */
export function prepareReactPlatformFixture(root: string, sourcePath = "src"): void {
  const repositoryRoot = path.resolve(root);
  let owner = path.resolve(repositoryRoot, sourcePath);
  while (owner !== repositoryRoot && !fs.existsSync(path.join(owner, "package.json"))) owner = path.dirname(owner);
  const manifestPath = path.join(fs.existsSync(path.join(owner, "package.json")) ? owner : repositoryRoot, "package.json");
  const manifest = fs.existsSync(manifestPath) ? object(JSON.parse(fs.readFileSync(manifestPath, "utf8"))) : {};
  const dependencies = object(manifest.dependencies ??= {});
  for (const [name, version] of Object.entries(reactDependencies)) dependencies[name] ??= version;
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  if (!fs.existsSync(workspaceNodeModules)) throw new Error("Workspace dependencies are not installed.");
  const localNodeModules = path.join(fs.existsSync(path.join(owner, "package.json")) ? owner : repositoryRoot, "node_modules");
  if (!fs.existsSync(localNodeModules)) {
    fs.symlinkSync(workspaceNodeModules, localNodeModules, process.platform === "win32" ? "junction" : "dir");
  }

  const configPath = path.join(repositoryRoot, ".monoatlas/config.yaml");
  if (fs.existsSync(configPath)) {
    const configuration = readRepositoryConfig(repositoryRoot);
    const config = object(configuration.authored ?? configuration.parsed);
    const packages = object(config.externalPackages ??= {});
    const declaration = (name: string, entries: string[]) => {
      const installed = object(JSON.parse(fs.readFileSync(path.join(workspaceNodeModules, name, "package.json"), "utf8")));
      packages[name] ??= {
        version: installed.version,
        entries: Object.fromEntries(entries.map((entry) => [entry, { capabilities: ["browser"], kind: "runtime" }])),
      };
    };
    declaration("react", [".", "./jsx-runtime", "./jsx-dev-runtime"]);
    declaration("react-dom", ["./client"]);
    const mounted = configuration.configurationMounts?.find(({ keys }) => keys.length === 1 && keys[0] === "externalPackages");
    const newGroup = !mounted && config.architectureVersion === 4;
    const v4Fragment = ".monoatlas/config/external-packages.yaml";
    const destination = path.join(repositoryRoot, mounted?.file ?? (newGroup ? v4Fragment : ".monoatlas/config.yaml"));
    if (newGroup) fs.appendFileSync(configPath, "externalPackages: !include config/external-packages.yaml\n");
    fs.writeFileSync(destination, `${JSON.stringify(mounted || newGroup ? packages : config, null, 2)}\n`);
  }
}
