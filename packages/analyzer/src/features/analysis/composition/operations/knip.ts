import path from "node:path";

import { KNIP_ISSUE_RULES } from "#src/features/analysis/domain/provider-rules.js";
import { collectKnipReport, knipFindings } from "#src/features/analysis/infrastructure/knip/knip.js";
import { resolveClientTesting, resolvePackageTesting } from "#src/features/architecture/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import { requiredIntegrationDependencies } from "#src/features/repository/observations.js";

type RunOptions = Parameters<typeof collectKnipReport>[0];
type ReportOptions = NonNullable<Parameters<typeof knipFindings>[1]>;
type KnipReport = Parameters<typeof knipFindings>[0];
type KnipResult = ReturnType<typeof knipFindings>;

export function normalizeKnipReport(report: KnipReport, options: ReportOptions = {}): KnipResult {
  const { root = process.cwd(), scaffoldSettings } = options;
  const integrationDependencies = scaffoldSettings?.architecture
    ? requiredIntegrationDependencies({ root, architecture: scaffoldSettings.architecture, paths: scaffoldSettings.paths })
    : new Map<string, Set<string>>();
  const testingDependencies = new Map<string, Set<string>>();
  if (scaffoldSettings?.testing) {
    const { testing, paths } = scaffoldSettings;
    const plans = [
      ...(Object.hasOwn(testing, "client") ? [resolveClientTesting(paths, testing.client)] : []),
      ...(testing.packages ?? []).map((entry) => resolvePackageTesting(paths, entry)),
    ];
    for (const plan of plans) testingDependencies.set(path.resolve(root, plan.manifest), new Set(Object.keys(plan.dependencies)));
  }
  return knipFindings(report, options, { integrationDependencies, testingDependencies });
}

export function runKnip(options: RunOptions = {}): KnipResult {
  const { root = process.cwd(), ruleControls = {}, ignores = [], repositoryConfig = null, onEvidence } = options;
  const enabledIssueTypes = Object.entries(KNIP_ISSUE_RULES)
    .filter(([, metadata]) =>
      isRuleEnabled(ruleControls, metadata.ruleId, undefined, { root }),
    )
    .map(([issueType]) => issueType);
  if (enabledIssueTypes.length === 0) return { diagnostics: [], scaffoldFiles: [] };

  const { report, version, mode } = collectKnipReport({ ...options, root }, enabledIssueTypes);
  const scaffoldSettings = repositoryConfig
    ? {
      architecture: repositoryConfig.architecture,
      paths: repositoryConfig.paths,
      testing: repositoryConfig.testing,
      selection: repositoryConfig.scaffolding?.selection ?? { excluded: [], examples: [] },
      includeRoots: (["packages", "tests"] as const).filter((role) => repositoryConfig.paths[role] !== null),
    }
    : null;
  onEvidence?.({ version, mode });
  return normalizeKnipReport(report, {
    root,
    ruleControls,
    ignores,
    version,
    scaffoldSettings,
  });
}
