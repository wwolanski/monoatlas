import path from "node:path";
import fs from "node:fs";

import { createReferenceArchitecture, createSeedDesignFromPreset, createServerSeedDesign, createSystemSeedDesign, getSeedPresets, getRepositoryModelReference } from "@repoatlas/analyzer/architecture";
import { readRepositoryConfig, resolveRepositoryConfig } from "@repoatlas/analyzer/config";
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
  const assigned = new Set();
  const featureDecisions = {};
  for (let index = 0; index < args.length; index += 1) {
    const [flag, inline] = args[index].split(/=(.*)/s);
    if (flag === "--dry-run" && inline === undefined && command === "seed") {
      options.dryRun = true;
      continue;
    }
    if (flag === "--list-presets" && inline === undefined && command === "seed") {
      if (options.listPresets) throw new Error("Duplicate --list-presets option");
      options.listPresets = true;
      continue;
    }
    if (!["--feature", "--layer", "--blueprint", "--decision", "--feature-decision", "--extension", "--preset",
      ...(command === "seed" ? ["--design", "--seed-preset", "--profile"] : [])].includes(flag)) {
      throw new Error(`Unknown repoatlas ${command} option: ${args[index]}`);
    }
    const value = inline ?? args[++index];
    if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
    if (flag === "--profile") {
      if (options.profile !== undefined) throw new Error("Duplicate --profile option");
      if (!["node-server", "full-system"].includes(value)) throw new Error("--profile supports node-server or full-system; omit it for the default React client seed.");
      options.profile = value;
    } else if (flag === "--design") {
      if (options.designFile !== undefined) throw new Error("Duplicate --design option");
      options.designFile = value;
    } else if (flag === "--seed-preset") {
      if (options.seedPreset !== undefined) throw new Error("Duplicate --seed-preset option");
      if (!/^[^@]+(?:@\d+)?$/.test(value)) throw new Error("--seed-preset requires ID or ID@VERSION, for example warehouse-management@1");
      options.seedPreset = value;
    } else if (flag === "--preset") {
      if (command !== "seed" && command !== "reference") throw new Error(`Unknown repoatlas ${command} option: ${args[index]}`);
      const [module, selection, extra] = value.split("=");
      const match = /^([^@=]+)@(\d+)$/.exec(selection ?? "");
      if (!module || !match || extra !== undefined) throw new Error("--preset requires MODULE=PRESET@VERSION, for example --preset backend-integration=standard@1");
      const presets = (options.presets ??= {});
      if (Object.hasOwn(presets, module)) throw new Error(`Duplicate --preset selection for ${module}`);
      presets[module] = { preset: match[1], version: Number(match[2]) };
    } else if (flag === "--decision" || flag === "--feature-decision" || flag === "--extension") {
      const [id, choice, extra] = value.split("=");
      if (!id || !choice || extra !== undefined) throw new Error(`${flag} requires ID=value`);
      const key = `${flag}:${id}`;
      if (assigned.has(key)) throw new Error(`Duplicate ${flag} selection for ${id}`);
      assigned.add(key);
      if (flag === "--extension" && !["true", "false"].includes(choice)) throw new Error("--extension requires ID=true or ID=false");
      if (flag === "--feature-decision") featureDecisions[id] = choice;
      else {
        const group = flag === "--decision" ? "decisions" : "extensions";
        (options.architecture[group] ??= {})[id] = flag === "--decision" ? choice : choice === "true";
      }
    } else if (flag === "--blueprint") options.architecture.blueprint = value;
    else if (flag === "--feature") options.featureName = value;
    else if (flag === "--layer") {
      const [role, name, extra] = value.split("=");
      if (!name || extra !== undefined) throw new Error("--layer requires role=name, for example --layer domain=model");
      (options.architecture.layers ??= {})[role] = name;
    }
  }
  if ((options.presets || Object.keys(featureDecisions).length) && !options.featureName) {
    throw new Error(`${options.presets ? "--preset" : "--feature-decision"} requires an explicit --feature NAME`);
  }
  if (options.profile && (options.listPresets || options.seedPreset || options.designFile !== undefined || options.featureName || options.presets || Object.keys(options.architecture).length)) {
    throw new Error("--profile combines only with --dry-run and --format. Customize a seed through its design API and --design.");
  }
  if (options.listPresets && (options.seedPreset || options.designFile !== undefined || options.featureName || options.presets ||
      Object.keys(options.architecture).length || options.dryRun)) {
    throw new Error("--list-presets cannot be combined with seed generation options.");
  }
  if (options.presets || Object.keys(featureDecisions).length) {
    const featureName = options.featureName;
    const feature = (options.architecture.features ??= {})[featureName] ??= {};
    if (options.presets) feature.presets = { ...(feature.presets ?? {}), ...options.presets };
    if (Object.keys(featureDecisions).length) feature.decisions = { ...(feature.decisions ?? {}), ...featureDecisions };
  }
  delete options.presets;
  if (options.designFile !== undefined && (options.seedPreset || Object.keys(options.architecture).length || options.featureName)) {
    throw new Error("--design cannot be combined with --seed-preset or feature, blueprint, layer, decision, extension or preset overrides. Edit and re-export the complete design instead.");
  }
  return options;
}

function readDesign(root, filename) {
  let contents;
  if (filename === "-") {
    if (process.stdin.isTTY) throw new Error("--design - requires a JSON document on standard input.");
    contents = fs.readFileSync(0, "utf8");
  } else {
    const absolute = path.resolve(root, filename);
    if (!fs.lstatSync(absolute).isFile()) throw new Error("Seed design must be a regular JSON file.");
    contents = fs.readFileSync(absolute, "utf8");
  }
  try { return JSON.parse(contents); }
  catch { throw new Error("Seed design must contain valid JSON exported by the repository designer."); }
}

function mergeArchitecture(configArchitecture, overrideArchitecture) {
  if (!configArchitecture) return overrideArchitecture;
  return {
    ...configArchitecture,
    ...overrideArchitecture,
    layers: { ...configArchitecture.layers, ...overrideArchitecture.layers },
    decisions: { ...configArchitecture.decisions, ...overrideArchitecture.decisions },
    extensions: { ...configArchitecture.extensions, ...overrideArchitecture.extensions },
    features: Object.fromEntries([...new Set([
      ...Object.keys(configArchitecture.features ?? {}),
      ...Object.keys(overrideArchitecture.features ?? {}),
    ])].map((featureName) => {
      const configured = configArchitecture.features?.[featureName] ?? {};
      const override = overrideArchitecture.features?.[featureName] ?? {};
      const merged = {
        ...configured,
        ...override,
        decisions: { ...configured.decisions, ...override.decisions },
        extensions: { ...configured.extensions, ...override.extensions },
      };
      const presets = { ...configured.presets, ...override.presets };
      if (Object.keys(presets).length || Object.hasOwn(configured, "presets") || Object.hasOwn(override, "presets")) {
        merged.presets = presets;
      } else {
        delete merged.presets;
      }
      return [featureName, merged];
    })),
  };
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
    if (options.listPresets) {
      const presets = getSeedPresets();
      write(format === "json" ? JSON.stringify({ apiVersion: "repoatlas.seed-presets/v1", presets }) : presets.map((preset) =>
        `${preset.id}@${preset.version} — ${preset.label}\n  ${preset.description}\n  Features: ${preset.featureNames.join(", ")}\n  Examples: ${preset.selection.examples.map(({ id }) => id).join(", ") || "none"}`).join("\n\n"));
      return { ok: true, command, diagnostics: [], errors: [], presets };
    }
    let seedOptions;
    if (options.profile === "full-system") {
      seedOptions = { design: createSystemSeedDesign(), ...(options.dryRun === undefined ? {} : { dryRun: options.dryRun }) };
    } else if (options.profile === "node-server") {
      seedOptions = { design: createServerSeedDesign(), ...(options.dryRun === undefined ? {} : { dryRun: options.dryRun }) };
    } else if (options.designFile !== undefined) {
      seedOptions = { design: readDesign(root, options.designFile), ...(options.dryRun === undefined ? {} : { dryRun: options.dryRun }) };
    } else if (options.seedPreset) {
      const presetId = options.seedPreset;
      const preset = getSeedPresets().find(({ id, version }) => presetId === id || presetId === `${id}@${version}`);
      if (options.featureName && preset && options.featureName !== preset.featureNames[0]) {
        throw new Error(`--seed-preset ${presetId} defines feature "${preset.featureNames[0]}"; --feature must match that name. Use the seed design API to rename recipe owners explicitly.`);
      }
      const design = createSeedDesignFromPreset(options.seedPreset, {
        architecture: options.architecture,
        ...(options.featureName ? { featureNames: [options.featureName] } : {}),
      });
      seedOptions = { design, ...(options.dryRun === undefined ? {} : { dryRun: options.dryRun }) };
    } else {
      seedOptions = { ...options };
      delete seedOptions.seedPreset;
      delete seedOptions.listPresets;
    }
    const seed = seedWorkspace(path.resolve(root), seedOptions);
    write(format === "json" ? JSON.stringify({ command, ...seed }) :
      `${seed.dryRun ? "Planned" : "Created"} ${seed.architecture.profile} v${seed.architecture.version} seed in ${path.resolve(root)}\n` +
      seed.entries.map((entry) => `  ${entry.path}${entry.kind === "directory" ? "/" : ""} — ${entry.reason.message}`).join("\n") +
      (seed.design.apiVersion === "repoatlas.system-seed-design/v1"
        ? "\nNext: npm install; npm run build; npm test; npm run dev. Verify: npm run check. Provision selected integrations and run any database migration as explicit deployment tasks. Dependencies are not installed by seed."
        : seed.design.apiVersion === "repoatlas.server-seed-design/v1"
        ? "\nNext: npm install; npm run build; npm test; npm start. Development: npm run dev. Dependencies are not installed by seed."
        : seed.design.apiVersion === "repoatlas.repository-design/v1"
        ? "\nNext: npm install; npm run build; npm test. Each application has an owner-specific dev script in the root package.json. Dependencies are not installed by seed."
        : "\nNext: npm install; npx playwright install chromium; npm run dev. Verify: npm test; npm run build; npm run check. Dependencies are not installed by seed."));
    return { ok: true, command, diagnostics: [], errors: [], seed };
  }
  const state = readRepositoryConfig(repositoryRoot);
  if (state.parsed?.configVersion === 2) {
    if (forwarded.length) throw new TypeError("Configuration v2 reference uses each declared application and unit. Edit their explicit choices in the repository design instead of supplying unqualified feature overrides.");
    const reference = getRepositoryModelReference(state.parsed);
    write(format === "json" ? JSON.stringify(reference) : [
      `RepoAtlas repository model v1 — ${reference.fingerprint}`,
      ...reference.applications.map((app) => `Application ${app.id}: ${app.profile.id}@${app.profile.version}; workspace ${app.workspaceId}; ${app.root}; ${app.support}\n${app.units.map((unit) => `  ${app.id}/${unit.id}: ${unit.path}`).join("\n")}`),
      ...reference.packages.map((pkg) => `Package ${pkg.id}: ${pkg.name}; workspace ${pkg.workspaceId}; ${pkg.root}; ${pkg.capabilities.join(", ")}`),
      ...reference.unmanaged.map((entry) => `Unmanaged ${entry.workspaceId}: ${entry.root}; ${entry.reason}`),
      "Checks: not run.",
    ].join("\n"));
    return { ok: true, command, diagnostics: [], errors: [], reference };
  }
  const config = state.parsed === undefined ? null : resolveRepositoryConfig(state.parsed, state.directory);
  const architecture = mergeArchitecture(config?.architecture, options.architecture);
  const reference = createReferenceArchitecture({ ...options, architecture, ...(config?.architecture ? { paths: config.paths } : {}) });
  write(format === "json" ? JSON.stringify({ apiVersion: `repoatlas.reference/v${reference.version}`, ...reference }) :
    `RepoAtlas feature-layered v${reference.version} — frontend reference\n` +
    reference.decisionRecord.filter((entry) => entry.active).map((entry) => `  [${architectureDecisionCatalog.modules[entry.module].label}] ${entry.id}=${entry.value} (${entry.scope}; ${entry.source})\n`).join("") +
    (reference.presetRecord ?? []).map((preset) => `  [${preset.module}] preset ${preset.preset}@${preset.version} (${preset.scope}; ${preset.status})\n` +
      Object.entries(preset.decisions ?? {}).map(([id, value]) => `    ${id}=${value} (preset)\n`).join("") +
      (preset.deviations ?? []).map((deviation) => `    ${deviation.id}=${deviation.value} (deviation from ${deviation.presetValue}; ${deviation.source})\n`).join("")).join("") +
    (reference.flows?.length ? reference.flows.map((flow) => `  ${flow.kind} flow: ${[flow.from, flow.via, flow.to].filter(Boolean).join(" -> ")}\n    ${flow.description}\n`).join("") : "") +
    reference.nodes.map((node) => `${"  ".repeat(node.path.split("/").length - 1)}${node.path.split("/").at(-1)}${node.kind === "directory" ? "/" : ""} — ${node.description}`).join("\n"));
  return { ok: true, command, diagnostics: [], errors: [], reference };
}
