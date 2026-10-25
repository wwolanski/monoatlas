import {
  analyzeTypeLocality,
  formatTypeLocalityReport,
} from "#src/infrastructure/repository/type-locality.mjs";
import { loadConfig } from "#src/infrastructure/configuration/load-config.js";

const json = process.argv.includes("--format=json");
const errors = [];
const notices = [];
let diagnostics;
try {
  const config = loadConfig();
  if (config.paths.tsconfig === null) {
    notices.push("Type locality: skipped (paths.tsconfig is null; RepoAtlas's TypeScript analysis is disabled)");
    if (!json) console.log(
      "Type locality: skipped (paths.tsconfig is null; RepoAtlas's TypeScript analysis is disabled)",
    );
    diagnostics = [];
  } else {
    const packagesRoot = config.paths.packages
      ? config.paths.packages.replaceAll("\\", "/").replace(/\/$/, "")
      : null;
    const packageProjects = packagesRoot
      ? (config.typescript?.projects ?? []).filter((project) => {
          const normalized = project.replaceAll("\\", "/");
          return normalized.startsWith(`${packagesRoot}/`);
        })
      : [];
    diagnostics = analyzeTypeLocality({
      root: config.root,
      tsconfigPath: config.paths.tsconfig,
      tsconfigPaths: packageProjects,
      sourceRoots: [config.paths.source, config.paths.packages].filter(Boolean),
      ignoredPrefixes: config.typeLocality?.ignoredPrefixes,
      ruleControls: config.rules,
      featuresRoot: config.paths.features,
      entrypoints: config.rules?.["BOUNDARY-007"]?.options?.entrypoints,
      packagesRoot: config.paths.packages,
      packagePolicy: config.packagePolicy,
    });
  }
} catch (error) {
  errors.push({ message: `Type locality check could not start: ${error instanceof Error ? error.message : String(error)}` });
  process.exitCode = 1;
}

if (json) {
  console.log(JSON.stringify({ diagnostics: diagnostics ?? [], errors, notices }));
} else {
  for (const error of errors) console.error(error.message);
  if (diagnostics?.length === 0) console.log("Type locality: no violations");
  else if (diagnostics) process.stderr.write(`${formatTypeLocalityReport(diagnostics)}\n`);
}
if (diagnostics?.some((diagnostic) => diagnostic.severity === "error")) process.exitCode = 1;
