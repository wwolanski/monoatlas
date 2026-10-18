import path from "node:path";

import { createReferenceArchitecture } from "#src/architecture/reference.js";
import { loadConfig } from "#src/config/load-config.js";
import { seedWorkspace } from "#src/workspace/seed-workspace.js";

function parseOptions(command, args) {
  const options = { architecture: {} };
  const fields = { "--api-style": "apiStyle", "--ui-style": "uiStyle", "--http-client": "httpClient" };
  for (let index = 0; index < args.length; index += 1) {
    const [flag, inline] = args[index].split(/=(.*)/s);
    if (flag === "--dry-run" && inline === undefined && command === "seed") {
      options.dryRun = true;
      continue;
    }
    if (!["--feature", "--layer", ...Object.keys(fields)].includes(flag)) {
      throw new Error(`Unknown repoatlas ${command} option: ${args[index]}`);
    }
    const value = inline ?? args[++index];
    if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
    if (flag === "--feature") options.featureName = value;
    else if (flag === "--layer") {
      const [role, name, extra] = value.split("=");
      if (!name || extra !== undefined) throw new Error("--layer requires role=name, for example --layer ui=presentation");
      (options.architecture.layers ??= {})[role] = name;
    } else options.architecture[fields[flag]] = value;
  }
  return options;
}

export function runArchitectureCommand({ command, root, repositoryRoot, forwarded, format, write }) {
  const options = parseOptions(command, forwarded);
  if (command === "seed") {
    const seed = seedWorkspace(path.resolve(root), options);
    write(format === "json" ? JSON.stringify({ command, ...seed }) :
      `${seed.dryRun ? "Planned" : "Created"} feature-layered v1 seed in ${path.resolve(root)}\n` +
      seed.files.map((file) => `  ${file}`).join("\n") +
      "\nRun repoatlas check from the new repository. Configure your frontend build tool to use src/app/main.ts.");
    return { ok: true, command, diagnostics: [], errors: [], seed };
  }
  const config = loadConfig(repositoryRoot);
  const architecture = config.architecture
    ? { ...config.architecture, ...options.architecture, layers: { ...config.architecture.layers, ...options.architecture.layers } }
    : options.architecture;
  const reference = createReferenceArchitecture({ ...options, architecture, ...(config.architecture ? { paths: config.paths } : {}) });
  write(format === "json" ? JSON.stringify({ apiVersion: "repoatlas.reference/v1", ...reference }) :
    `RepoAtlas feature-layered v1 — frontend reference\n` +
    reference.nodes.map((node) => `${"  ".repeat(node.path.split("/").length - 1)}${node.path.split("/").at(-1)}${node.kind === "directory" ? "/" : ""} — ${node.description}`).join("\n"));
  return { ok: true, command, diagnostics: [], errors: [], reference };
}
