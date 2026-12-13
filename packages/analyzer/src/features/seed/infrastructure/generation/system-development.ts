import type { RepositoryModelConfig } from "#src/features/architecture/index.js";
import type { RenderedOwner, Manifest } from "#src/features/seed/infrastructure/generation/generation-model.js";
/** Start the client and API after the initial package and server watch builds succeed. */
export function developmentSource({ packages, server, client }: { packages: readonly string[]; server: string; client: string }): string {
  const args = packages.map((root) => JSON.stringify(root)).join(", ");
  const binary = (workspace: string, executable: string) => JSON.stringify("../".repeat(workspace.split("/").length) + "node_modules/" + executable);
  return `import { spawn } from "node:child_process";
const children = [];
let stopping = false;
let forced;
function stop(code = 0) {
  if (stopping) return;
  stopping = true; process.exitCode = code;
  for (const child of children) child.kill("SIGTERM");
  forced = setTimeout(() => { for (const child of children) child.kill("SIGKILL"); }, 5000);
  forced.unref();
}
function start(args, cwd = ".", persistent = true, waitForWatch = false) {
  const child = spawn(process.execPath, args, { cwd,
    stdio: waitForWatch ? ["inherit", "pipe", "inherit"] : "inherit", env: process.env });
  children.push(child);
  child.once("error", () => stop(1));
  child.once("exit", (code) => {
    if (!stopping && (persistent || code !== 0)) stop(code || 1);
    if (children.every((item) => item.exitCode !== null || item.signalCode !== null)) clearTimeout(forced);
  });
  return new Promise((resolve) => {
    let timer;
    const done = (value) => { clearTimeout(timer); resolve(value); };
    if (waitForWatch) {
      let pending = "";
      timer = setTimeout(() => { process.stderr.write("Compiler watch startup timed out.\\n"); stop(1); done(false); }, 30000);
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        process.stdout.write(chunk);
        const lines = (pending + chunk).split(/\\r?\\n/);
        pending = lines.pop() ?? "";
        for (const line of lines) {
          const completed = line.match(/Found (\\d+) errors?\\. Watching for file changes\\./);
          if (!completed) continue;
          if (Number(completed[1]) !== 0) { stop(1); done(false); }
          else done(!stopping);
        }
      });
    }
    child.once("exit", (code) => done(code === 0 && !stopping));
    child.once("error", () => done(false));
  });
}
process.once("SIGINT", () => stop());
process.once("SIGTERM", () => stop());
// TypeScript is pinned; English, plain completion messages gate each initial watch emit.
const watchFlags = ["--watch", "--preserveWatchOutput", "--pretty", "false", "--locale", "en"];
if (await start(["node_modules/@typescript/native/bin/tsc", "-b", ${args}], ".", false) &&
    await start(["node_modules/@typescript/native/bin/tsc", "-b", ${args}, ...watchFlags], ".", true, true) &&
    await start([${binary(server, "@typescript/native/bin/tsc")}, "-p", "tsconfig.build.json", ...watchFlags], ${JSON.stringify(server)}, true, true)) {
  void start(["--env-file-if-exists=.env", "--watch", "dist/src/app/bootstrap/main.js"], ${JSON.stringify(server)});
  void start([${binary(client, "vite/bin/vite.js")}, "--host", "127.0.0.1", "--port", process.env.CLIENT_PORT ?? "5173", "--strictPort"], ${JSON.stringify(client)});
}
`;
}

/** Derive start and build commands from the workspaces participating in the system contract. */
export function repositorySystemDevelopment(
  config: RepositoryModelConfig, owners: readonly RenderedOwner[], manifests: Map<string, Manifest>,
): { scripts: Record<string, string>; launcher: string; readme: string } | null {
  if (!config.system) return null;
  const consumers = new Set(Object.values(config.system.consumers).map(({ owner }) => owner));
  const providers = new Set(Object.values(config.system.operations).map(({ owner }) => owner));
  const clients = owners.filter((owner) => owner.kind === "application" && consumers.has(owner.id));
  const servers = owners.filter((owner) => owner.kind === "server" && providers.has(owner.id));
  const packages = owners.filter((owner) => owner.kind === "package");
  if (clients.length !== 1 || servers.length !== 1 || !packages.length) return null;
  const [client] = clients;
  const [server] = servers;
  const flags = (group: readonly RenderedOwner[]) => group.map(({ root }) => "--workspace " + manifests.get(root)!.name).join(" ");
  const applications = owners.filter((owner) => owner.kind !== "package");
  const browserTests = manifests.get(client.root)!.scripts?.["test:e2e"];
  return {
    scripts: {
      "build:packages": "npm run build " + flags(packages),
      build: "npm run build:packages && npm run build " + flags(applications),
      pretest: "npm run build:packages",
      ...(browserTests ? { "pretest:e2e": "npm run build:packages", "test:e2e": "npm run test:e2e " + flags([client]) } : {}),
      dev: "node scripts/dev.mjs",
      start: "npm start " + flags([server]),
    },
    launcher: developmentSource({ packages: packages.map(({ root }) => root), server: server.root, client: client.root }),
    readme: [
      "# POS/WMS example", "",
      "Start the React client and Fastify API from the repository root using the Node version in package.json.", "",
      "```sh", "npm install", "npm run dev", "```", "",
      "Open http://127.0.0.1:5173. Vite forwards requests to the API on port 3000. Set CLIENT_PORT and PORT to use different ports.",
      "A reservation changes the stock seen by every client. Restart the API to restore the example inventory.", "",
      "## Package layouts", "",
      ...packages.map(({ id, root }) => {
        const { layout, features } = config.packages[id].policy;
        const description = layout === "feature-layered"
          ? "Each feature exposes its own index.ts. Features in this package include " + Object.keys(features ?? {}).sort().join(", ") + "."
          : layout === "layered" ? "One set of layers serves the whole package."
          : layout === "flat" ? "Source files can be grouped by topic without a layer hierarchy." : "Layers are detected from the source tree.";
        return "- `" + root + "` (" + layout + "). " + description;
      }), "",
      ...(server.packageDependencies?.includes(config.packages.warehouse?.name) ? [
        "To trace a reservation, follow the API stock adapter into the warehouse package. The stock use case calls movements through its public index and saves the balance in memory.", "",
      ] : []),
      "## Verification", "",
      "Run `npm test` for the unit and integration tests.",
      ...(browserTests ? ["Install Chromium once with `npx playwright install chromium`, then run `npm run test:e2e` for the browser test."] : []),
      "Use `npm run build` to build the packages and applications, then `npm start` to serve the compiled API.", "",
    ].join("\n"),
  };
}
