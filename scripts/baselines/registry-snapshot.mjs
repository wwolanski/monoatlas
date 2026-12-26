import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  collectRuleDefinitions,
  lintMessageRegistry,
  validateRuleRegistry,
} from "@monoatlas/analyzer/registry";
import {
  applicationCatalog,
  architectureDecisionCatalog,
  getRuleArchitectureMetadata,
  resolveRuleApplications,
  uiPresentationPolicyEffects,
  validatePolicyEffectRegistry,
} from "@monoatlas/analyzer/architecture";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const acceptanceCorpusFiles = [
  ["rule-coverage", "scripts/acceptance/rule-coverage-consumer.mjs", "Cross-profile installed-consumer checks for public entries, typed sources and integrations."],
  ["source-lint", "scripts/acceptance/fixtures/source-lint.mjs", "Installed owner source diagnostics, controls, inspection, evidence and emitted imports."],
  ["core-boundaries", "scripts/acceptance/core-boundaries.mjs", "Core module-boundary installed-consumer scenarios."],
  ["ports-and-adapters", "scripts/acceptance/ports-and-adapters.mjs", "Ports-and-adapters installed-consumer scenarios."],
  ["composition-port-bindings", "scripts/acceptance/composition-port-bindings.mjs", "Installed composition port binding recognition, inspection, and configured rule controls."],
  ["package-core", "scripts/acceptance/package-core.mjs", "Package core-boundary installed-consumer scenarios."],
  ["react", "scripts/acceptance/react.mjs", "React installed-consumer scenarios."],
  ["styles", "scripts/acceptance/styles.mjs", "Styles installed-consumer scenarios."],
  ["ui-presentation-style-policy", "scripts/acceptance/ui-presentation-style-policy.mjs", "Installed UI presentation and style policy scenarios with real browser evidence."],
  ["query", "scripts/acceptance/query.mjs", "TanStack Query installed-consumer scenarios."],
  ["state", "scripts/acceptance/state.mjs", "State architecture installed-consumer scenarios."],
  ["zustand", "scripts/acceptance/zustand.mjs", "Zustand installed-consumer scenarios."],
  ["xstate", "scripts/acceptance/xstate.mjs", "XState installed-consumer scenarios."],
  ["global-state", "scripts/acceptance/global-state.mjs", "Global-state installed-consumer scenarios."],
  ["policy-projection-consumer", "scripts/acceptance/policy-projection-consumer.mjs", "Policy projection and inspection consumer scenarios."],
];

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

function listTestFiles(directory, pattern) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) return listTestFiles(filename, pattern);
    return entry.isFile() && pattern.test(entry.name) ? [filename] : [];
  }).sort();
}

function countByKind(entries) {
  return Object.fromEntries([...new Set(entries.map(({ definition }) => definition.kind))].sort()
    .map((kind) => [kind, entries.filter(({ definition }) => definition.kind === kind).length]));
}

export function buildRegistrySnapshot({ expectedCounts: expectedSnapshotCounts, apiVersion, additionalAcceptanceCorpora = [] }) {
  validateRuleRegistry(lintMessageRegistry);
  validatePolicyEffectRegistry(architectureDecisionCatalog, lintMessageRegistry);

  const definitions = collectRuleDefinitions(lintMessageRegistry)
    .map(({ category, name, definition }) => ({ category, name, definition }))
    .sort((left, right) => left.definition.code < right.definition.code ? -1 : left.definition.code > right.definition.code ? 1 : 0);
  const counts = { total: definitions.length, ...countByKind(definitions) };
  if (JSON.stringify(stable(counts)) !== JSON.stringify(stable(expectedSnapshotCounts))) {
    throw new Error("Built-in registry count changed: expected " + JSON.stringify(expectedSnapshotCounts) + ", received " + JSON.stringify(counts) + ". Stop and review the scope before updating the baseline.");
  }

  const testFiles = ["packages/analyzer/tests", "packages/cli/tests", "tests"]
    .flatMap((directory) => listTestFiles(path.join(repositoryRoot, directory),
      directory === "tests" ? /\.test\.m?[jt]s$/ : /\.test\.m?ts$/)).sort();
  const testSources = testFiles.map((filename) => ({
    path: path.relative(repositoryRoot, filename).split(path.sep).join("/"),
    source: fs.readFileSync(filename, "utf8"),
  }));
  const acceptanceCorpora = [...acceptanceCorpusFiles, ...additionalAcceptanceCorpora].map(([id, relativePath, description]) => {
    const filename = path.join(repositoryRoot, relativePath);
    if (!fs.existsSync(filename)) throw new Error(`Acceptance corpus is missing: ${relativePath}`);
    const source = fs.readFileSync(filename, "utf8");
    const ruleIds = definitions.map(({ definition }) => definition.code).filter((ruleId) =>
      new RegExp(`(^|[^A-Za-z0-9-])${ruleId}([^A-Za-z0-9-]|$)`).test(source),
    );
    return {
      id,
      path: relativePath,
      description,
      ruleIds,
      evidence: "reference-only",
      limitation: "Textual rule ID references identify a related corpus; this baseline does not run the suite or claim complete positive/negative semantic coverage.",
    };
  });
  const resolvedApplications = resolveRuleApplications({}).applications
    .sort((left, right) => left.ruleId < right.ruleId ? -1 : left.ruleId > right.ruleId ? 1 : left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
  const applicationByRuleId = new Map(resolvedApplications.map((application) => [application.ruleId, application]));

  const effects = new Map();
  const effectProjections = new Map();
  const architectureByRuleId = new Map();
  for (const { definition } of definitions) {
    const metadata = getRuleArchitectureMetadata(definition.code);
    architectureByRuleId.set(definition.code, metadata);
    for (const effect of metadata.effects) {
      const normalizedProjection = stable(effect.projection);
      const previousProjection = effectProjections.get(effect.id);
      if (previousProjection && JSON.stringify(previousProjection) !== JSON.stringify(normalizedProjection)) {
        throw new Error(`Inconsistent public projection metadata for effect ${effect.id}.`);
      }
      effectProjections.set(effect.id, normalizedProjection);
      effects.set(effect.id, true);
    }
  }

  const entries = definitions.map(({ category, name, definition }) => {
    const architecture = architectureByRuleId.get(definition.code);
    const application = applicationByRuleId.get(definition.code);
    const testReferences = testSources.filter(({ source }) =>
      new RegExp(`(^|[^A-Za-z0-9-])${definition.code}([^A-Za-z0-9-]|$)`).test(source),
    ).map(({ path: testPath }) => testPath);
    const effectRefs = definition.configuration.architecture.effects;
    return {
      category,
      name,
      contract: definition,
      architecture: {
        projection: architecture.projection.support,
        effectRefs,
      },
      application: application ? {
        id: application.id,
        applicability: application.applicability,
        activation: {
          unresolvedInputs: application.unresolvedInputs.map(({ path: inputPath, role }) => ({ path: inputPath, role }))
            .sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : left.role < right.role ? -1 : left.role > right.role ? 1 : 0),
        },
        executorRefs: definition.executors.map((_, index) => index),
        limitations: {
          contractReason: "contract.configuration.architecture.reason",
          effectRefs,
        },
        controls: {
          enabled: application.controls.enabled,
          severity: application.controls.severity,
          exceptions: application.controls.exceptions,
        },
        execution: application.execution.status,
      } : null,
      references: {
        sourceTests: testReferences,
        acceptanceCorpora: acceptanceCorpora.filter(({ ruleIds }) => ruleIds.includes(definition.code)).map(({ id }) => id),
        semanticCheck: {
          status: "not-asserted",
          positive: [],
          negative: [],
        },
      },
    };
  });

  const architectureEffects = Object.fromEntries([...effects.keys()].sort().map((id) => {
    const definition = [...architectureDecisionCatalog.policyEffects.definitions, ...uiPresentationPolicyEffects].find((effect) => effect.id === id);
    if (!definition) throw new Error(`Public architecture catalog is missing referenced effect ${id}.`);
    return [id, { definition, runtimeProjection: effectProjections.get(id) }];
  }));

  return stable({
    apiVersion,
    source: {
      registry: "@monoatlas/analyzer/registry",
      architecture: "@monoatlas/analyzer/architecture",
      registryValidation: "validateRuleRegistry(lintMessageRegistry)",
      policyEffectValidation: "validatePolicyEffectRegistry(architectureDecisionCatalog, lintMessageRegistry)",
      applicationResolution: {
        api: "resolveRuleApplications({})",
        references: [],
        packageRoles: [],
        note: "Captures the resolver's built-in default application projection with no resolved architecture references or package role contexts; this is not execution evidence.",
      },
      testReferenceScan: "packages/analyzer/tests/**/*.test.{ts,mts}, packages/cli/tests/**/*.test.{ts,mts}, tests/**/*.test.{js,mjs,ts,mts}; exact public rule ID text references only",
      acceptanceReferences: "Named scripts/acceptance corpora linked only where the script contains the exact public rule ID; reference-only, not run by this baseline.",
    },
    counts,
    applicationCatalog,
    architectureEffects,
    acceptanceCorpora,
    entries,
    evidenceLimitations: [
      "Registry validation confirms contract completeness and policy references; it does not establish checker semantics.",
      "sourceTests are textual references to the rule ID, not proof that a checker executed or that an assertion passed.",
      "acceptanceCorpora are linked by exact rule ID mentions in source; a link is not proof of full behavioral coverage.",
      "A semantic check is not asserted unless a separate review records evidence; all positive and negative arrays remain empty here.",
      "No positive or negative semantic coverage is asserted by this snapshot.",
    ],
  });
}

export function serializeRegistrySnapshot(value) {
  const ordered = stable(value);
  const fields = Object.entries(ordered).map(([key, item]) => {
    const serialized = key === "entries"
      ? `[\n${item.map((entry) => `    ${JSON.stringify(stable(entry))}`).join(",\n")}\n  ]`
      : JSON.stringify(item, null, 2).split("\n").map((line) => `  ${line}`).join("\n").slice(2);
    return `  ${JSON.stringify(key)}: ${serialized}`;
  });
  return `{\n${fields.join(",\n")}\n}`;
}

export function checkRegistrySnapshot({ write = false } = {}) {
  const destination = path.join(repositoryRoot, "packages/analyzer/tests/fixtures/registry-baselines/testing-system-registry-baseline.json");
  const expectedCounts = { total: 420, rule: 419, "project-validation": 1 };
  const baseline = serializeRegistrySnapshot(buildRegistrySnapshot({ expectedCounts,
    apiVersion: "monoatlas.testing-system-registry-baseline/v1", additionalAcceptanceCorpora: [
      ["testing-system", "scripts/acceptance/testing-system.mjs", "Installed runner discovery, execution, ownership, metadata, controls, coverage, and polyglot evidence."],
    ] })) + "\n";
  if (write) {
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, baseline);
    console.log(`Recorded reviewed testing-system registry contract (${expectedCounts.total} entries).`);
  } else {
    if (!fs.existsSync(destination) || fs.readFileSync(destination, "utf8") !== baseline) throw new Error("Testing-system contract drift. Review before recording a new baseline with --write.");
    console.log(`Testing-system registry contract matches (${expectedCounts.total} entries).`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.length === 1 && args[0] !== "--write") throw new Error("Usage: registry-snapshot.mjs [--write]");
  checkRegistrySnapshot({ write: args[0] === "--write" });
}
