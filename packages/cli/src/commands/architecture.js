import path from "node:path";

import { createReferenceArchitecture } from "@repoatlas/analyzer/architecture";
import { loadConfig } from "@repoatlas/analyzer/config";
import { seedWorkspace } from "@repoatlas/analyzer/workspace";
import { architectureDecisionCatalog } from "@repoatlas/analyzer/architecture";
import { architectureConfigSchema } from "@repoatlas/analyzer/architecture";
import { validateArchitectureCatalog } from "@repoatlas/analyzer/architecture";
import { lintMessageRegistry } from "@repoatlas/analyzer/registry";

validateArchitectureCatalog(architectureDecisionCatalog, {
  ruleIds: Object.values(lintMessageRegistry).flatMap((category) => Object.values(category).map((rule) => rule.code)),
});

function parseOptions(command, args) {
  const options = { architecture: {} };
  const fields = { "--api-style": "apiStyle", "--ui-style": "uiStyle", "--http-client": "httpClient" };
  const assigned = new Set();
  for (let index = 0; index < args.length; index += 1) {
    const [flag, inline] = args[index].split(/=(.*)/s);
    if (flag === "--dry-run" && inline === undefined && command === "seed") {
      options.dryRun = true;
      continue;
    }
    if (!["--feature", "--layer", "--architecture-version", "--blueprint", "--decision", "--extension", ...Object.keys(fields)].includes(flag)) {
      throw new Error(`Unknown repoatlas ${command} option: ${args[index]}`);
    }
    const value = inline ?? args[++index];
    if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
    if (flag === "--decision" || flag === "--extension") {
      const [id, choice, extra] = value.split("=");
      if (!id || !choice || extra !== undefined) throw new Error(`${flag} requires ID=value`);
      const key = `${flag}:${id}`;
      if (assigned.has(key)) throw new Error(`Duplicate ${flag} selection for ${id}`);
      assigned.add(key);
      if (flag === "--extension" && !["true", "false"].includes(choice)) throw new Error("--extension requires ID=true or ID=false");
      const group = flag === "--decision" ? "decisions" : "extensions";
      (options.architecture[group] ??= {})[id] = flag === "--decision" ? choice : choice === "true";
    } else if (flag === "--architecture-version") {
      if (!["1", "2"].includes(value)) throw new Error("--architecture-version must be 1 or 2");
      options.architecture.version = Number(value);
    } else if (flag === "--blueprint") options.architecture.blueprint = value;
    else if (flag === "--feature") options.featureName = value;
    else if (flag === "--layer") {
      const [role, name, extra] = value.split("=");
      if (!name || extra !== undefined) throw new Error("--layer requires role=name, for example --layer ui=presentation");
      (options.architecture.layers ??= {})[role] = name;
    } else options.architecture[fields[flag]] = value;
  }
  const decisionOptions = ["blueprint", "decisions", "extensions"].some((key) => Object.hasOwn(options.architecture, key));
  if (decisionOptions && options.architecture.version === 1) throw new Error("Decision selections require --architecture-version 2");
  if (decisionOptions) options.architecture.version = 2;
  return options;
}

export function runArchitectureCommand({ command, root, repositoryRoot, forwarded, format, write }) {
  if (command === "decisions") {
    if (forwarded.some((flag) => flag !== "--schema")) throw new Error("Usage: repoatlas decisions [--schema] [--format json|text]");
    const discovery = forwarded.includes("--schema") ? architectureConfigSchema : { apiVersion: "repoatlas.architecture-decisions/v1", ...architectureDecisionCatalog };
    write(forwarded.includes("--schema") || format !== "text" ? JSON.stringify(discovery, null, 2) : Object.entries(architectureDecisionCatalog.modules)
      .filter(([id, module]) => module.extension || Object.values(architectureDecisionCatalog.decisions).some((decision) => decision.module === id))
      .map(([id, module]) => {
        const extension = module.extension ? architectureDecisionCatalog.extensions[module.extension] : null;
        const header = `${module.label} (${module.scope}${extension ? `; optional extension ${module.extension}` : ""}${extension?.requires.length ? `; requires ${extension.requires.join(", ")}` : ""})`;
        const choices = Object.entries(architectureDecisionCatalog.decisions).filter(([, decision]) => decision.module === id)
          .map(([key, decision]) => `  ${key}: ${Object.keys(decision.options).join(" | ")}\n    ${decision.description}`);
        return [header, ...choices].join("\n");
      }).join("\n\n"));
    return { ok: true, command, diagnostics: [], errors: [], discovery };
  }
  const options = parseOptions(command, forwarded);
  if (command === "seed") {
    const seed = seedWorkspace(path.resolve(root), options);
    write(format === "json" ? JSON.stringify({ command, ...seed }) :
      `${seed.dryRun ? "Planned" : "Created"} feature-layered v${seed.architecture.version} seed in ${path.resolve(root)}\n` +
      seed.files.map((file) => `  ${file}`).join("\n") +
      "\nRun repoatlas check from the new repository. Configure your frontend build tool to use src/app/main.ts.");
    return { ok: true, command, diagnostics: [], errors: [], seed };
  }
  const config = loadConfig(repositoryRoot);
  if (config.architecture && options.architecture.version && options.architecture.version !== config.architecture.version) {
    throw new Error("Cannot overlay architecture contract versions. Configure the intended version in .repoatlas/config.yaml before previewing its decisions.");
  }
  const architecture = config.architecture
    ? { ...config.architecture, ...options.architecture, layers: { ...config.architecture.layers, ...options.architecture.layers },
      ...(config.architecture.version === 2 ? {
        decisions: { ...config.architecture.decisions, ...options.architecture.decisions },
        extensions: { ...config.architecture.extensions, ...options.architecture.extensions },
      } : {}) }
    : options.architecture;
  const reference = createReferenceArchitecture({ ...options, architecture, ...(config.architecture ? { paths: config.paths } : {}) });
  write(format === "json" ? JSON.stringify({ apiVersion: `repoatlas.reference/v${reference.version}`, ...reference }) :
    `RepoAtlas feature-layered v${reference.version} — frontend reference\n` +
    (reference.decisionRecord ? reference.decisionRecord.filter((entry) => entry.active).map((entry) => `  [${architectureDecisionCatalog.modules[entry.module].label}] ${entry.id}=${entry.value} (${entry.scope}; ${entry.source})\n`).join("") : "") +
    (reference.flows?.length ? reference.flows.map((flow) => `  ${flow.kind} flow: ${[flow.from, flow.via, flow.to].filter(Boolean).join(" -> ")}\n    ${flow.description}\n`).join("") : "") +
    reference.nodes.map((node) => `${"  ".repeat(node.path.split("/").length - 1)}${node.path.split("/").at(-1)}${node.kind === "directory" ? "/" : ""} — ${node.description}`).join("\n"));
  return { ok: true, command, diagnostics: [], errors: [], reference };
}
