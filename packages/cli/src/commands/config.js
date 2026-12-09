import { authorRepositoryConfiguration } from "@repoatlas/analyzer/architecture";
import {
  readRepositoryConfig,
  resolveRepositoryConfig,
} from "@repoatlas/analyzer/config";

import { writeJson } from "#cli/presentation/write-json.js";

const apiVersion = "repoatlas.config-proposal/v1";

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
  const lines = ["RepoAtlas configuration review", "This is a read-only validation of the canonical repository model."];
  if (result.errors.length > 0) {
    lines.push("", ...result.errors.map((error) => `ERROR ${error.code}: ${error.message}${error.hint ? `\nHint: ${error.hint}` : ""}`));
    return lines.join("\n");
  }
  lines.push("", "Canonical configuration:", JSON.stringify(result.proposal, null, 2));
  lines.push("", "Resolved repository model:", JSON.stringify(result.model, null, 2));
  return lines.join("\n");
}

/** Validate and display the complete canonical config without changing the repository. */
export function runConfigCommand({ command = "config", root, repositoryRoot, forwarded, format = "json", write }) {
  if (!forwarded.includes("--proposal")) {
    const result = resultError(command, "CONFIG_PROPOSAL_REQUIRED", "The config command requires --proposal.", "Run `repoatlas config --proposal` to review a complete configuration proposal.");
    if (format === "text") write(formatText(result));
    else writeJson(write, result);
    return result;
  }

  let state;
  try {
    state = readRepositoryConfig(repositoryRoot ?? root);
  } catch (error) {
    const result = resultError(command, "CONFIG_READ_ERROR", error instanceof Error ? error.message : String(error));
    if (format === "text") write(formatText(result));
    else writeJson(write, result);
    return result;
  }
  if (state.parsed === undefined) {
    const result = resultError(command, "CONFIG_MISSING", "No .repoatlas/config.yaml exists to propose from.", `Run \`repoatlas init\` in \`${state.directory}\` to prepare the repository, then review its detected configuration.`);
    if (format === "text") write(formatText(result));
    else writeJson(write, result);
    return result;
  }
  try {
    const resolved = resolveRepositoryConfig(state.parsed, state.directory);
    const proposal = authorRepositoryConfiguration(state.authored ?? state.parsed);
    const result = {
      apiVersion,
      command,
      ok: true,
      proposal,
      model: resolved.model,
      introducedDeclarations: [],
      originalContractIssues: [],
      errors: [],
    };
    if (format === "text") write(formatText(result));
    else writeJson(write, result);
    return result;
  } catch (error) {
    const result = resultError(command, "CONFIG_PROPOSAL_INVALID", error instanceof Error ? error.message : String(error));
    if (format === "text") write(formatText(result));
    else writeJson(write, result);
    return result;
  }
}
