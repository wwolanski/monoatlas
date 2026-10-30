import fs from "node:fs";
import path from "node:path";
import {
  materializeRepositoryConfig,
  readRepositoryConfig,
  resolveRepositoryConfig,
  validateExplicitRepositoryConfig,
  validateRepositoryConfigValues,
} from "@repoatlas/analyzer/config";
import { resolveClientApplication, resolveApplicationPaths, validateExplicitArchitecture, proposeRepositoryModelConversion } from "@repoatlas/analyzer/architecture";

const apiVersion = "repoatlas.config-proposal/v1";
const isMapping = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function addLeaves(value, field, fields) {
  if (isMapping(value) && Object.keys(value).length > 0) {
    for (const [key, nested] of Object.entries(value)) addLeaves(nested, `${field}.${key}`, fields);
    return;
  }
  fields.push(field);
}

function hasDeclaredPath(value, field) {
  let current = value;
  for (const part of field.split(".")) {
    if (!isMapping(current) || !Object.hasOwn(current, part)) return false;
    current = current[part];
  }
  return true;
}

function introducedDeclarations(original, proposed, field = "", fields = []) {
  if (!isMapping(proposed)) {
    if (field && original === undefined) fields.push(field);
    return fields;
  }
  for (const [key, value] of Object.entries(proposed)) {
    const currentField = field ? `${field}.${key}` : key;
    if (!isMapping(original) || !Object.hasOwn(original, key)) {
      addLeaves(value, currentField, fields);
    } else {
      introducedDeclarations(original[key], value, currentField, fields);
    }
  }
  return fields.sort();
}

function resolvedFeatureRoot(original, proposed) {
  if (proposed.applications) {
    const application = resolveClientApplication(proposed.applications);
    // Reject authored derived paths instead of silently replacing them in the proposal.
    resolveApplicationPaths(proposed.applications, original.paths ?? {});
    return application.paths.features;
  }
  const featureRoot = original.paths?.features;
  return typeof featureRoot === "string" ? featureRoot : null;
}

function featureNames(directory, original, proposed) {
  const scope = resolvedFeatureRoot(original, proposed);
  if (!scope) return [];
  if (path.isAbsolute(scope) || scope.split(/[\\/]/).some((part) => part === "..")) {
    throw new TypeError(`Feature path "${scope}" must stay inside the repository before feature names can be discovered.`);
  }
  const absolute = path.resolve(directory, scope);
  let stats;
  try {
    stats = fs.statSync(absolute);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw new Error(`Feature path "${scope}" could not be inspected: ${error.message}`);
  }
  if (!stats.isDirectory()) throw new TypeError(`Feature path "${scope}" must be a directory.`);
  return fs.readdirSync(absolute, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function resultError(command, code, message, hint) {
  return {
    apiVersion,
    command,
    ok: false,
    proposal: null,
    introducedDeclarations: [],
    originalContractIssues: [],
    errors: [{ stage: "configuration-proposal", code, message, ...(hint ? { hint } : {}) }],
  };
}

function formatText(result) {
  const lines = ["RepoAtlas configuration proposal", "This is a read-only proposal. Review every default before saving or using it."];
  if (result.errors.length > 0) {
    lines.push("", ...result.errors.map((error) => `ERROR ${error.code}: ${error.message}${error.hint ? `\nHint: ${error.hint}` : ""}`));
    return lines.join("\n");
  }
  lines.push("", `Introduced declarations (${result.introducedDeclarations.length}):`);
  lines.push(...(result.introducedDeclarations.length ? result.introducedDeclarations.map((field) => `- ${field}`) : ["- none"]));
  lines.push("", `Original configuration contract issues (${result.originalContractIssues.length}):`);
  lines.push(...(result.originalContractIssues.length
    ? result.originalContractIssues.map(({ field, code, message }) => `- ${code} ${field}: ${message}`)
    : ["- none"]));
  lines.push("", "Proposed complete configuration:", JSON.stringify(result.proposal, null, 2));
  return lines.join("\n");
}

/** Propose a complete config from authored values without changing the repository. */
export function runConfigCommand({ command = "config", root, repositoryRoot, forwarded, format = "json", write }) {
  if (!forwarded.includes("--proposal")) {
    const result = resultError(command, "CONFIG_PROPOSAL_REQUIRED", "The config command requires --proposal.", "Run `repoatlas config --proposal` to review a complete configuration proposal.");
    write(format === "text" ? formatText(result) : JSON.stringify(result));
    return result;
  }

  let state;
  try {
    state = readRepositoryConfig(repositoryRoot ?? root);
  } catch (error) {
    const result = resultError(command, "CONFIG_READ_ERROR", error instanceof Error ? error.message : String(error));
    write(format === "text" ? formatText(result) : JSON.stringify(result));
    return result;
  }
  if (state.parsed === undefined) {
    const result = resultError(command, "CONFIG_MISSING", "No .repoatlas/config.yaml exists to propose from.", `Run \`repoatlas init\` in \`${state.directory}\` to prepare the repository, then review its detected configuration.`);
    write(format === "text" ? formatText(result) : JSON.stringify(result));
    return result;
  }

  const versionFlags = forwarded.filter((argument) => argument.startsWith("--to-version"));
  if (versionFlags.length) {
    const index = forwarded.indexOf(versionFlags[0]);
    const version = versionFlags[0].split("=")[1] ?? forwarded[index + 1];
    if (versionFlags.length !== 1 || version !== "2") throw new TypeError("--to-version supports only 2, as a read-only conversion proposal from a complete v1 configuration.");
    const conversion = proposeRepositoryModelConversion(state.parsed);
    write(format === "json" ? JSON.stringify(conversion) : ["RepoAtlas v1 → v2 conversion proposal", conversion.status,
      ...conversion.tasks.map(({ field, message }) => `${field}: ${message}`), ...conversion.notes,
      ...(conversion.candidate ? [JSON.stringify(conversion.candidate, null, 2)] : [])].join("\n"));
    return { ok: conversion.status === "proposed", command, diagnostics: [], errors: [], conversion };
  }
  if (state.parsed.configVersion === 2) {
    resolveRepositoryConfig(state.parsed, state.directory);
    const result = { apiVersion, command, ok: true, proposal: state.parsed, introducedDeclarations: [], originalContractIssues: [], errors: [] };
    write(format === "text" ? formatText(result) : JSON.stringify(result));
    return result;
  }

  const originalContractIssues = validateExplicitRepositoryConfig(state.parsed);
  const blockingIssues = originalContractIssues.filter((issue) =>
    issue.field === ".repoatlas/config.yaml" ||
    !["missing-declaration", "required"].includes(issue.code) && hasDeclaredPath(state.parsed, issue.field));
  if (blockingIssues.length > 0) {
    const result = {
      apiVersion,
      command,
      ok: false,
      proposal: null,
      introducedDeclarations: [],
      originalContractIssues,
      errors: blockingIssues.map((issue) => ({ stage: "configuration-proposal", ...issue })),
    };
    write(format === "text" ? formatText(result) : JSON.stringify(result));
    return result;
  }

  try {
    validateRepositoryConfigValues(state.parsed);
    const featureNamesForProposal = featureNames(state.directory, state.parsed,
      materializeRepositoryConfig(state.parsed));
    const completeOriginalIssues = state.parsed.architecture === undefined
      ? originalContractIssues
      : [...originalContractIssues.filter((issue) => !issue.field.startsWith("architecture")),
        ...validateExplicitArchitecture(state.parsed.architecture, { featureNames: featureNamesForProposal })];
    const discoveredBlockingIssues = completeOriginalIssues.filter((issue) =>
      issue.field === ".repoatlas/config.yaml" ||
      !["missing-declaration", "required"].includes(issue.code) && hasDeclaredPath(state.parsed, issue.field));
    if (discoveredBlockingIssues.length > 0) {
      const result = {
        apiVersion,
        command,
        ok: false,
        proposal: null,
        introducedDeclarations: [],
        originalContractIssues: completeOriginalIssues,
        errors: discoveredBlockingIssues.map((issue) => ({ stage: "configuration-proposal", ...issue })),
      };
      write(format === "text" ? formatText(result) : JSON.stringify(result));
      return result;
    }
    const proposal = materializeRepositoryConfig(state.parsed, { featureNames: featureNamesForProposal });
    resolveRepositoryConfig(proposal, state.directory);
    const result = {
      apiVersion,
      command,
      ok: true,
      proposal,
      introducedDeclarations: introducedDeclarations(state.parsed, proposal),
      originalContractIssues: completeOriginalIssues,
      errors: [],
    };
    write(format === "text" ? formatText(result) : JSON.stringify(result));
    return result;
  } catch (error) {
    const result = resultError(command, "CONFIG_PROPOSAL_INVALID", error instanceof Error ? error.message : String(error));
    result.originalContractIssues = originalContractIssues;
    write(format === "text" ? formatText(result) : JSON.stringify(result));
    return result;
  }
}
