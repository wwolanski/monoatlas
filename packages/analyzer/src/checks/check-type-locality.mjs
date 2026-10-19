import {
  analyzeTypeLocality,
  formatTypeLocalityReport,
} from "#src/checks/type-locality.mjs";
import { loadConfig } from "#src/config/load-config.js";

let diagnostics;
try {
  const config = loadConfig();
  if (config.paths.tsconfig === null) {
    console.log(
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
      entrypoints: config.rules?.["ARCH-007"]?.options?.entrypoints,
      packagesRoot: config.paths.packages,
      packagePolicy: config.packagePolicy,
    });
  }
} catch (error) {
  console.error(
    `Type locality check could not start: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
}

if (diagnostics?.length === 0) {
  console.log("Type locality: no violations");
} else if (diagnostics) {
  process.stderr.write(`${formatTypeLocalityReport(diagnostics)}\n`);
  process.exitCode = 1;
}
