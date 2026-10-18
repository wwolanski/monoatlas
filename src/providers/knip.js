import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { minimatch } from "minimatch";

import { createDiagnostic } from "#src/core/diagnostic.js";
import { DEFAULT_REPOATLAS_TSCONFIG } from "#src/config/load-config.js";
import { getRuleControl, isRuleEnabled } from "#src/config/rule-controls.js";

const KNIP_NO_TSCONFIG = ".repoatlas/.repoatlas-no-tsconfig.json";

export const KNIP_ISSUE_RULES = Object.freeze({
  files: {
    ruleId: "DEAD-001",
    capability: "project.dead-code.files",
    severity: "warning",
  },
  exports: {
    ruleId: "DEAD-002",
    capability: "project.dead-code.exports",
    severity: "warning",
  },
  types: {
    ruleId: "DEAD-003",
    capability: "project.dead-code.types",
    severity: "warning",
  },
  enumMembers: {
    ruleId: "DEAD-004",
    capability: "project.dead-code.enum-members",
    severity: "warning",
  },
  duplicates: {
    ruleId: "DEAD-005",
    capability: "project.exports.duplicates",
    severity: "warning",
  },
  dependencies: {
    ruleId: "DEPS-001",
    capability: "project.dependencies.unused",
    severity: "warning",
  },
  devDependencies: {
    ruleId: "DEPS-002",
    capability: "project.dependencies.dev-unused",
    severity: "warning",
  },
  unlisted: {
    ruleId: "DEPS-003",
    capability: "project.dependencies.unlisted",
    severity: "error",
  },
  unresolved: {
    ruleId: "DEPS-004",
    capability: "project.dependencies.unresolved",
    severity: "error",
  },
  cycles: {
    ruleId: "DEPS-005",
    capability: "project.dependencies.cycles",
    severity: "warning",
  },
});

export function resolveKnipRuntime() {
  const require = createRequire(import.meta.url);
  const entry = require.resolve("knip");
  const packageRoot = path.resolve(path.dirname(entry), "..");
  const manifest = JSON.parse(
    fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"),
  );
  return {
    bin: path.join(packageRoot, "bin", "knip.js"),
    version: manifest.version,
  };
}

function parseKnipJson(output) {
  const lines = output.trim().split(/\r?\n/).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const parsed = JSON.parse(lines[index]);
      if (Array.isArray(parsed?.issues)) return parsed;
    } catch {
      // Knip may emit non-JSON notices before its reporter output.
    }
  }
  throw new Error("Knip did not produce a valid JSON report.");
}

function flattenItems(items) {
  return items.flatMap((item) => (Array.isArray(item) ? [item] : [item]));
}

function itemName(item, issueType) {
  if (Array.isArray(item)) {
    return item.map((entry) => entry.name).filter(Boolean).join(" -> ");
  }
  if (issueType === "files") return item.name || "unused file";
  return item.name || item.specifier || issueType;
}

function normalizeKnipFile(root, file) {
  const normalized = file.replaceAll("\\", "/");
  const relative = path.isAbsolute(normalized)
    ? path.relative(root, normalized)
    : normalized;
  return path.posix.normalize(
    relative.replaceAll("\\", "/").replace(/^\.\//, ""),
  );
}

function isIgnoredKnipFile(file, ignores) {
  if (!file || file === ".") return false;
  return ignores.some((pattern) =>
    minimatch(file, pattern, { dot: true, matchBase: false }),
  );
}

export function normalizeKnipReport(
  report,
  {
    root = process.cwd(),
    ruleControls = {},
    ignores = [],
    version = "unknown",
  } = {},
) {
  const diagnostics = [];
  for (const entry of report.issues ?? []) {
    for (const [issueType, metadata] of Object.entries(KNIP_ISSUE_RULES)) {
      const values = entry[issueType];
      if (!Array.isArray(values)) continue;
      const control = getRuleControl(ruleControls, metadata.ruleId);
      if (!control.enabled) continue;
      const severity = control.severity ?? metadata.severity;

      for (const item of flattenItems(values)) {
        const locationItem = Array.isArray(item) ? item[0] : item;
        const file = entry.file ? normalizeKnipFile(root, entry.file) : null;
        if (isIgnoredKnipFile(file, ignores)) continue;
        if (
          file &&
          !isRuleEnabled(ruleControls, metadata.ruleId, file, { root })
        ) {
          continue;
        }
        const name = itemName(item, issueType);
        diagnostics.push(
          createDiagnostic({
            ruleId: metadata.ruleId,
            capability: metadata.capability,
            provider: { id: "knip", rule: issueType, version },
            severity,
            certainty: "static-approximation",
            message: `Knip reported ${issueType}: ${name}. Review framework entry points or add a scoped exception when this is intentional.`,
            ...(file
              ? {
                  location: {
                    file,
                    ...(locationItem?.line ? { line: locationItem.line } : {}),
                    ...(locationItem?.col ? { column: locationItem.col } : {}),
                  },
                }
              : {}),
            evidence: { issueType, item },
            fix: {
              available: ["dependencies", "exports", "types", "files"].includes(
                issueType,
              ),
              automatic: false,
            },
          }),
        );
      }
    }
  }
  return diagnostics;
}

export function runKnip({
  root = process.cwd(),
  config = ".repoatlas/knip.json",
  directory = null,
  project = DEFAULT_REPOATLAS_TSCONFIG,
  ruleControls = {},
  ignores = [],
  execute = spawnSync,
} = {}) {
  const enabledIssueTypes = Object.entries(KNIP_ISSUE_RULES)
    .filter(([, metadata]) =>
      isRuleEnabled(ruleControls, metadata.ruleId, undefined, { root }),
    )
    .map(([issueType]) => issueType);
  if (enabledIssueTypes.length === 0) return [];

  const runtime = resolveKnipRuntime();
  const configPath = path.resolve(root, config);
  if (!fs.existsSync(configPath)) {
    throw new Error(
      `Knip config "${config}" could not be found at "${configPath}". ` +
        "Set tools.knip.config to an existing repository-relative file.",
    );
  }
  const args = [
    runtime.bin,
    "--reporter",
    "json",
    "--no-progress",
    "--include",
    enabledIssueTypes.join(","),
  ];
  // A monorepo may keep package.json and node_modules below the repository
  // root. Run Knip from that package when init detected one, while keeping
  // repository-relative config and project paths explicit.
  if (directory) args.push("--directory", directory);
  // In workspaces, Knip resolves its default tsconfig independently for each
  // workspace. A single --tsConfig path is joined to every workspace path,
  // so `client/tsconfig.json` would incorrectly become
  // `client/client/tsconfig.json` for the frontend and an invalid path for
  // sibling packages. `auto` therefore leaves tsconfig discovery to Knip.
  // An explicit null still uses the sentinel file for non-TypeScript mode.
  if (project !== "auto") {
    args.push("--tsConfig", project ?? KNIP_NO_TSCONFIG);
  }
  args.push("--config", configPath);
  const result = execute(process.execPath, args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) throw result.error;
  let report;
  try {
    report = parseKnipJson(result.stdout ?? "");
  } catch (error) {
    if (result.status !== 0) {
      throw new Error((result.stderr || result.stdout || "Knip failed").trim());
    }
    throw error;
  }
  return normalizeKnipReport(report, {
    root,
    ruleControls,
    ignores,
    version: runtime.version,
  });
}
