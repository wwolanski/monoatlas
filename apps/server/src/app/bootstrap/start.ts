import { readFile } from "node:fs/promises";
import { findPackageJSON } from "node:module";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createWorkspaceServer } from "../assembly/workspace.ts";

function parseArguments(argv: string[]): { repositoryRoot: string; port: number; explorer: boolean } {
  let repositoryRoot = process.cwd();
  let port = 0;
  let explorer = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--root") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) throw new Error("--root requires a repository directory.");
      repositoryRoot = isAbsolute(value) ? value : resolve(value);
      index += 1;
    } else if (argument === "--port") {
      const value = Number(argv[index + 1]);
      if (!Number.isInteger(value) || value < 0 || value > 65535) throw new Error("--port must be an integer from 0 to 65535.");
      port = value;
      index += 1;
    } else if (argument === "--explorer") {
      explorer = true;
    } else if (argument === "--help") {
      process.stdout.write(`Usage: npm run workspace:${explorer ? "explorer" : "web"} -- [--root DIRECTORY] [--port PORT]\n`);
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${argument}`);
    }
  }
  return { repositoryRoot, port, explorer };
}

async function cliBinPath(): Promise<string> {
  const manifestPath = findPackageJSON(import.meta.resolve("@monoatlas/cli"));
  if (!manifestPath) throw new Error("Could not resolve the installed @monoatlas/cli package.");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as { bin?: string | Record<string, string> };
  const binPath = typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.matlas;
  if (!binPath) throw new Error("The installed @monoatlas/cli package does not declare its matlas executable.");
  return resolve(dirname(manifestPath), binPath);
}

async function startFromCommandLine(): Promise<void> {
  const { repositoryRoot, port, explorer } = parseArguments(process.argv.slice(2));
  const staticRoot = fileURLToPath(new URL(`../../../../../dist/${explorer ? "explorer" : "web"}`, import.meta.url));
  const cliPath = await cliBinPath();
  const handle = await createWorkspaceServer({ repositoryRoot, staticRoot, cliPath, port });
  const { host: addressHost, port: addressPort } = handle.address();
  process.stdout.write(`MonoAtlas workspace for ${repositoryRoot} at http://${addressHost}:${addressPort}\n`);
  const shutdown = () => { void handle.close().finally(() => process.exit(0)); };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

void startFromCommandLine().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
