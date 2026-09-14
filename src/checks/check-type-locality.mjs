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
    diagnostics = analyzeTypeLocality({
      root: config.root,
      tsconfigPath: config.paths.tsconfig,
      sourceRoots: [config.paths.source, config.paths.packages].filter(Boolean),
      ignoredPrefixes: config.typeLocality?.ignoredPrefixes,
      ruleControls: config.rules,
      featuresRoot: config.paths.features,
      packagesRoot: config.paths.packages,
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
