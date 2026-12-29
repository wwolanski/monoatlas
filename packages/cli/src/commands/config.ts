import { authorRepositoryConfiguration, isArchitectureDefaultsConfig } from "@monoatlas/analyzer/architecture";
import {
  readRepositoryConfig,
  resolveRepositoryConfig,
  validateExplicitRepositoryConfig,
} from "@monoatlas/analyzer/config";

import type { CliResult } from "#cli/cli-contract.types.js";
import { writeJson } from "#cli/presentation/write-json.js";

const apiVersion = "monoatlas.config-proposal/v1";

function isRepositoryConfig(input: unknown): input is Parameters<typeof authorRepositoryConfiguration>[0] {
  return validateExplicitRepositoryConfig(input).length === 0;
}

function resultError(command: string, code: string, message: string, hint?: string) {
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

function formatText(result: { errors: { code: string; message: string; hint?: string }[]; proposal: unknown; model?: unknown }) {
  const lines = ["MonoAtlas configuration review", "This is a read-only validation of the canonical repository model."];
  if (result.errors.length > 0) {
    lines.push("", ...result.errors.map((error) => `ERROR ${error.code}: ${error.message}${error.hint ? `\nHint: ${error.hint}` : ""}`));
    return lines.join("\n");
  }
  lines.push("", "Canonical configuration:", JSON.stringify(result.proposal, null, 2));
  lines.push("", "Resolved repository model:", JSON.stringify(result.model, null, 2));
  return lines.join("\n");
}

/** Validate and display the complete canonical config without changing the repository. */
export function runConfigCommand({ command = "config", root, repositoryRoot, forwarded, format = "json", write }: {
  command?: string; root: string; repositoryRoot?: string; forwarded: string[]; format?: "text" | "json"; write: (message: string) => void;
}): CliResult {
  if (!forwarded.includes("--proposal")) {
    const result = resultError(command, "CONFIG_PROPOSAL_REQUIRED", "The config command requires --proposal.", "Run `matlas config --proposal` to review a complete configuration proposal.");
    if (format === "text") write(formatText(result));
    else writeJson(write, result);
    return result;
  }

  let state: ReturnType<typeof readRepositoryConfig>;
  try {
    state = readRepositoryConfig(repositoryRoot ?? root);
  } catch (error) {
    // Versioned owner declarations are validated as part of reading the configuration.
    const invalidModel = error instanceof TypeError && error.name === "RepositoryModelError";
    const result = resultError(command, invalidModel ? "CONFIG_PROPOSAL_INVALID" : "CONFIG_READ_ERROR",
      error instanceof Error ? error.message : String(error));
    if (format === "text") write(formatText(result));
    else writeJson(write, result);
    return result;
  }
  if (state.parsed === undefined) {
    const result = resultError(command, "CONFIG_MISSING", "No .monoatlas/config.yaml exists to propose from.", `Run \`matlas init\` in \`${state.directory}\` to prepare the repository, then review its detected configuration.`);
    if (format === "text") write(formatText(result));
    else writeJson(write, result);
    return result;
  }
  try {
    const resolved = resolveRepositoryConfig(state.parsed, state.directory);
    const input = state.authored ?? state.parsed;
    if (!isRepositoryConfig(input)) throw new TypeError("Invalid repository configuration.");
    const proposal = isArchitectureDefaultsConfig(input) ? input : authorRepositoryConfiguration(input);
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
