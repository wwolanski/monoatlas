import fs from "node:fs";
import path from "node:path";

import { createReferenceArchitecture, createSeedDesignFromPreset, createServerSeedDesign, createSystemSeedDesign, getSeedPresets, getRepositoryModelReference } from "@monoatlas/analyzer/architecture";
import { architectureDecisionCatalog } from "@monoatlas/analyzer/architecture";
import { ownerArchitectureSchemas } from "@monoatlas/analyzer/architecture";
import { validateArchitectureCatalog } from "@monoatlas/analyzer/architecture";
import { readRepositoryConfig } from "@monoatlas/analyzer/config";
import { lintMessageRegistry } from "@monoatlas/analyzer/registry";
import { seedWorkspace } from "@monoatlas/analyzer/workspace";

import type { CommandOptions } from "#cli/cli-contract.types.js";
import { relativeReportPath } from "#cli/presentation/command-output.js";
import { isRecord } from "#cli/presentation/json-view.js";
import { writeJson } from "#cli/presentation/write-json.js";

interface CommandResult { ok: boolean; command: string; diagnostics: unknown[]; errors: unknown[]; [key: string]: unknown }
interface SeedResultDto {
  dryRun: boolean;
  architecture: { profile: string };
  entries: { path: string; kind: string; reason: { message: string } }[];
  design: { apiVersion: string };
  files: string[];
  directories: string[];
  [key: string]: unknown;
}
interface RepositoryConfigDto {
  parsed?: Record<string, unknown>;
  authored?: { architectureVersion?: 2 | 3 | 4 };
  configurationMounts?: ReturnType<typeof readRepositoryConfig>["configurationMounts"];
}

const seedWorkspaceTyped = seedWorkspace as (root: string, options: unknown) => unknown;

function isSeedResultDto(value: unknown): value is SeedResultDto {
  return isRecord(value) && typeof value.dryRun === "boolean" && isRecord(value.architecture) &&
    typeof value.architecture.profile === "string" && isRecord(value.design) && typeof value.design.apiVersion === "string" &&
    Array.isArray(value.files) && value.files.every((entry: unknown) => typeof entry === "string") &&
    Array.isArray(value.directories) && value.directories.every((entry: unknown) => typeof entry === "string") &&
    Array.isArray(value.entries) && value.entries.every((entry: unknown) => isRecord(entry) && typeof entry.path === "string" &&
      typeof entry.kind === "string" && isRecord(entry.reason) && typeof entry.reason.message === "string");
}

function seedWorkspaceResult(root: string, options: unknown): SeedResultDto {
  const result: unknown = seedWorkspaceTyped(root, options);
  if (!isSeedResultDto(result)) throw new TypeError("Seed generator returned an invalid seed DTO.");
  return result;
}

function isRepositoryConfigDto(value: unknown): value is RepositoryConfigDto {
  if (!isRecord(value)) return false;
  const authored = value.authored;
  const parsed = value.parsed;
  return (parsed === undefined || isRecord(parsed)) && (authored === undefined || isRecord(authored) &&
    (authored.architectureVersion === undefined || authored.architectureVersion === 2 || authored.architectureVersion === 3 || authored.architectureVersion === 4));
}

const registry: Record<string, Record<string, { code: string }>> = lintMessageRegistry;
validateArchitectureCatalog(architectureDecisionCatalog, {
  ruleIds: Object.values(registry).flatMap((category) => Object.values(category).map((rule) => rule.code)),
});

interface FeatureOptions {
  presets?: Record<string, { preset: string; version: number }>;
  decisions?: Record<string, string>;
}
interface Options {
  architecture: {
    features?: Record<string, FeatureOptions>;
    decisions?: Record<string, string>;
    extensions?: Record<string, boolean>;
    layers?: Record<string, string>;
    blueprint?: string;
  };
  dryRun?: boolean;
  listPresets?: boolean;
  profile?: string;
  designFile?: string;
  featureName?: string;
  seedPreset?: string;
  presets?: FeatureOptions["presets"];
}

function assignSeedOption(flag: string, value: string, options: Options): boolean {
  if (flag === "--profile") {
    if (options.profile !== undefined) throw new Error("Duplicate --profile option");
    if (!["node-server", "full-system"].includes(value)) throw new Error("--profile supports node-server or full-system; omit it for the default React client seed.");
    options.profile = value;
    return true;
  }
  if (flag === "--design") {
    if (options.designFile !== undefined) throw new Error("Duplicate --design option");
    options.designFile = value;
    return true;
  }
  if (flag === "--seed-preset") {
    if (options.seedPreset !== undefined) throw new Error("Duplicate --seed-preset option");
    if (!/^[^@]+(?:@\d+)?$/.test(value)) throw new Error("--seed-preset requires ID or ID@VERSION, for example warehouse-management@1");
    options.seedPreset = value;
    return true;
  }
  return false;
}

function assignPreset(value: string, options: Options): void {
  const [module, selection, extra] = value.split("=");
  const match = /^([^@=]+)@(\d+)$/.exec(selection ?? "");
  if (!module || !match || extra !== undefined) throw new Error("--preset requires MODULE=PRESET@VERSION, for example --preset backend-integration=standard@1");
  const presets = (options.presets ??= {});
  if (Object.hasOwn(presets, module)) throw new Error(`Duplicate --preset selection for ${module}`);
  presets[module] = { preset: match[1], version: Number(match[2]) };
}

function assignChoice(flag: string, value: string, options: Options, assigned: Set<string>, featureDecisions: Record<string, string>): void {
  const [id, choice, extra] = value.split("=");
  if (!id || !choice || extra !== undefined) throw new Error(`${flag} requires ID=value`);
  const key = `${flag}:${id}`;
  if (assigned.has(key)) throw new Error(`Duplicate ${flag} selection for ${id}`);
  assigned.add(key);
  if (flag === "--extension" && !["true", "false"].includes(choice)) throw new Error("--extension requires ID=true or ID=false");
  if (flag === "--feature-decision") featureDecisions[id] = choice;
  else if (flag === "--decision") (options.architecture.decisions ??= {})[id] = choice;
  else (options.architecture.extensions ??= {})[id] = choice === "true";
}

function assignArchitectureOption(flag: string, argument: string, value: string, command: string, options: Options,
  assigned: Set<string>, featureDecisions: Record<string, string>): void {
  if (flag === "--preset") {
    if (command !== "seed" && command !== "reference") throw new Error(`Unknown matlas ${command} option: ${argument}`);
    assignPreset(value, options);
  } else if (flag === "--decision" || flag === "--feature-decision" || flag === "--extension") {
    assignChoice(flag, value, options, assigned, featureDecisions);
  } else if (flag === "--blueprint") options.architecture.blueprint = value;
  else if (flag === "--feature") options.featureName = value;
  else if (flag === "--layer") {
    const [role, name, extra] = value.split("=");
    if (!name || extra !== undefined) throw new Error("--layer requires role=name, for example --layer domain=model");
    (options.architecture.layers ??= {})[role] = name;
  }
}

function parseOptions(command: string, args: string[]) {
  const options: Options = { architecture: {} };
  const assigned = new Set<string>();
  const featureDecisions: Record<string, string> = {};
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
      throw new Error(`Unknown matlas ${command} option: ${args[index]}`);
    }
    const value = inline ?? args[++index];
    if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
    if (!assignSeedOption(flag, value, options)) {
      assignArchitectureOption(flag, args[index - (inline === undefined ? 1 : 0)], value, command, options, assigned, featureDecisions);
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
  if (options.featureName && (options.presets || Object.keys(featureDecisions).length)) {
    const featureName = options.featureName;
    const feature: FeatureOptions = (options.architecture.features ??= {})[featureName] ??= {};
    if (options.presets) feature.presets = { ...(feature.presets ?? {}), ...options.presets };
    if (Object.keys(featureDecisions).length) feature.decisions = { ...(feature.decisions ?? {}), ...featureDecisions };
  }
  delete options.presets;
  if (options.designFile !== undefined && (options.seedPreset || Object.keys(options.architecture).length || options.featureName)) {
    throw new Error("--design cannot be combined with --seed-preset or feature, blueprint, layer, decision, extension or preset overrides. Edit and re-export the complete design instead.");
  }
  return options;
}

function readDesign(root: string, filename: string): unknown {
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

function currentSeedDesign(root: string, filename: string) {
  const design = readDesign(root, filename);
  if (isRecord(design) && typeof design.apiVersion === "string" && design.apiVersion.startsWith("monoatlas.system-seed-design/")) {
    const legacyFields = ["http", "persistence", "integrations", "exposeOpenApi"].filter((field) => Object.hasOwn(design, field));
    if (legacyFields.length) {
      throw new TypeError(`Legacy system seed fields are no longer supported: ${legacyFields.join(", ")}. Export the current complete design with owner-scoped application runtime options.`);
    }
  }
  return design;
}

function runDecisionsCommand(command: string, forwarded: string[], format: string | undefined, write: (message: string) => void): CommandResult {
  let schema = false;
  let profile = "react-client";
  let profileSpecified = false;
  for (let index = 0; index < forwarded.length; index += 1) {
    const [flag, inline] = forwarded[index].split(/=(.*)/s);
    if (flag === "--schema" && inline === undefined) {
      if (schema) throw new Error("--schema may only be specified once.");
      schema = true;
    } else if (flag === "--profile") {
      if (profileSpecified) throw new Error("--profile may only be specified once.");
      profileSpecified = true;
      profile = inline ?? forwarded[++index];
      if (!profile || profile.startsWith("--")) throw new Error("--profile requires a supported architecture profile.");
    } else throw new Error("Usage: matlas decisions [--schema [--profile react-client|node-server|package]] [--format json|text]");
  }
  if (!schema && profileSpecified) throw new Error("--profile is only available with --schema.");
  if (schema && !Object.hasOwn(ownerArchitectureSchemas, profile)) {
    throw new Error(`Unsupported architecture schema profile ${profile}. Choose ${Object.keys(ownerArchitectureSchemas).join(", ")}.`);
  }
  const schemas: Record<string, Readonly<Record<string, unknown>>> = ownerArchitectureSchemas;
  const profileSchema = schemas[profile] ?? ownerArchitectureSchemas["react-client"];
  const discovery = schema ? {
    $schema: profileSchema.$schema ?? "http://json-schema.org/draft-07/schema#",
    title: profileSchema.title ?? `MonoAtlas ${profile} owner architecture choices`,
    ...profileSchema,
  } : { apiVersion: "monoatlas.architecture-decisions/v1", ...architectureDecisionCatalog };
  if (schema || format !== "text") writeJson(write, discovery, 2);
  else write(Object.entries(architectureDecisionCatalog.modules)
    .filter(([id, module]) => module.extension || Object.values(architectureDecisionCatalog.decisions).some((decision) => decision.module === id))
    .map(([id, module]) => {
      const extension = module.extension ? architectureDecisionCatalog.extensions[module.extension] : null;
      const header = `${module.label} (${module.scope}${extension ? `; optional extension ${module.extension}` : ""}${extension?.requires?.length ? `; requires ${[extension.requires].flat().join(", ")}` : ""})`;
      const choices = Object.entries(architectureDecisionCatalog.decisions).filter(([, decision]) => decision.module === id)
        .map(([key, decision]) => `  ${key}: ${Object.keys(decision.options).join(" | ")}\n    ${decision.description}`);
      return [header, ...choices].join("\n");
    }).join("\n\n"));
  return { ok: true, command, diagnostics: [], errors: [], discovery };
}

export function runArchitectureCommand({ command, root, repositoryRoot, forwarded, format, reportPath, write }: CommandOptions & {
  command: string; repositoryRoot: string; reportPath?: string;
}): CommandResult {
  if (command === "decisions") return runDecisionsCommand(command, forwarded, format, write);
  const options = parseOptions(command, forwarded);
  if (command === "seed") {
    if (options.listPresets) {
      const presets = getSeedPresets();
      if (format === "json") writeJson(write, { apiVersion: "monoatlas.seed-presets/v1", presets });
      else write(presets.map((preset) =>
        `${preset.id}@${preset.version} — ${preset.label}\n  ${preset.description}\n  Features: ${preset.featureNames.join(", ")}\n  Examples: ${(preset.selection.examples ?? []).map(({ id }) => id).join(", ") || "none"}`).join("\n\n"));
      return { ok: true, command, diagnostics: [], errors: [], presets };
    }
    let seedOptions;
    if (options.profile === "full-system") {
      seedOptions = { design: createSystemSeedDesign(), ...(options.dryRun === undefined ? {} : { dryRun: options.dryRun }) };
    } else if (options.profile === "node-server") {
      seedOptions = { design: createServerSeedDesign(), ...(options.dryRun === undefined ? {} : { dryRun: options.dryRun }) };
    } else if (options.designFile !== undefined) {
      seedOptions = { design: currentSeedDesign(root, options.designFile), ...(options.dryRun === undefined ? {} : { dryRun: options.dryRun }) };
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
    const seedRoot = path.resolve(root);
    if (reportPath && !seedOptions.dryRun && fs.existsSync(seedRoot)) {
      const relative = relativeReportPath(reportPath, seedRoot);
      if (relative !== undefined) {
        const { files, directories } = seedWorkspaceResult(seedRoot, { ...seedOptions, dryRun: true });
        if (files.includes(relative) || directories.includes(relative)) {
          throw new Error(`--output conflicts with a generated seed path: ${reportPath}`);
        }
      }
    }
    const seed = seedWorkspaceResult(seedRoot, seedOptions);
    if (format === "json") writeJson(write, { command, ...seed });
    else write(`${seed.dryRun ? "Planned" : "Created"} ${seed.architecture.profile} seed in ${path.resolve(root)}\n` +
      seed.entries.map((entry) => `  ${entry.path}${entry.kind === "directory" ? "/" : ""} — ${entry.reason.message}`).join("\n") +
      (seed.design.apiVersion === "monoatlas.system-seed-design/v3"
        ? "\nNext: npm install; npm run build; npm test; npm run dev. Verify: npm run check. Provision selected integrations and run any database migration as explicit deployment tasks. Dependencies are not installed by seed."
        : seed.design.apiVersion === "monoatlas.server-seed-design/v2"
        ? "\nNext: npm install; npm run build; npm test; npm start. Development: npm run dev. Dependencies are not installed by seed."
        : seed.design.apiVersion === "monoatlas.repository-design/v2"
        ? "\nNext: npm install; npm run build; npm test. Each application has an owner-specific dev script in the root package.json. Dependencies are not installed by seed."
        : "\nNext: npm install; npx playwright install chromium; npm run dev. Verify: npm test; npm run build; npm run check. Dependencies are not installed by seed."));
    return { ok: true, command, diagnostics: [], errors: [], seed };
  }
  const stateValue: unknown = readRepositoryConfig(repositoryRoot);
  if (!isRepositoryConfigDto(stateValue)) throw new TypeError("Repository configuration result is invalid.");
  const state = stateValue;
  if (state.parsed !== undefined) {
    if (forwarded.length) throw new TypeError("Repository reference uses each declared application and unit. Edit their explicit choices in the repository design instead of supplying unqualified feature overrides.");
    const reference = getRepositoryModelReference(state.parsed, { ownerConfigurationVersion: state.authored?.architectureVersion,
      authoredConfiguration: state.authored, configurationMounts: state.configurationMounts });
    if (format === "json") writeJson(write, reference);
    else write([
      `MonoAtlas repository — ${reference.fingerprint}`,
      ...reference.applications.map((app) => `Application ${app.id}: ${app.profile.id}@${app.profile.version}; workspace ${app.workspaceId}; ${app.root}; ${app.support}\n${app.units.map((unit) => `  ${app.id}/${unit.id}: ${unit.path}`).join("\n")}`),
      ...reference.packages.map((pkg) => `Package ${pkg.id}: ${pkg.name}; workspace ${pkg.workspaceId}; ${pkg.root}; ${pkg.capabilities.join(", ")}`),
      ...reference.unmanaged.map((entry) => `Unmanaged ${entry.workspaceId}: ${entry.root}; ${entry.reason}`),
      "Checks: not run.",
    ].join("\n"));
    return { ok: true, command, diagnostics: [], errors: [], reference };
  }
  const reference = createReferenceArchitecture(options);
  if (format === "json") writeJson(write, { apiVersion: `monoatlas.reference/v${reference.version}`, ...reference });
  else write(`MonoAtlas feature-layered v${reference.version} — frontend reference\n` +
    reference.decisionRecord.filter((entry) => entry.active).map((entry) => `  [${architectureDecisionCatalog.modules[entry.module].label}] ${entry.id}=${entry.value} (${entry.scope}; ${entry.source})\n`).join("") +
    (reference.presetRecord ?? []).map((preset) => `  [${preset.module}] preset ${preset.preset}@${preset.version} (${preset.scope}; ${preset.status})\n` +
      Object.entries(preset.decisions ?? {}).map(([id, value]) => `    ${id}=${value} (preset)\n`).join("") +
      (preset.deviations ?? []).map((deviation) => `    ${deviation.id}=${deviation.value} (deviation from ${deviation.presetValue}; ${deviation.source})\n`).join("")).join("") +
    (reference.flows?.length ? reference.flows.map((flow) => `  ${flow.kind} flow: ${[flow.from, flow.via, flow.to].filter(Boolean).join(" -> ")}\n    ${flow.description}\n`).join("") : "") +
    reference.nodes.map((node) => `${"  ".repeat(node.path.split("/").length - 1)}${node.path.split("/").at(-1)}${node.kind === "directory" ? "/" : ""} — ${node.description}`).join("\n"));
  return { ok: true, command, diagnostics: [], errors: [], reference };
}
