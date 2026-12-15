import { proposeTestingSystemMigration } from "#src/features/architecture/index.js";
import type { TestingSystemMigrationChoice } from "#src/features/architecture/index.js";
import { assertChangeFields, createMonorepoPlanContext, finishMonorepoPlan } from "#src/features/changes/application/monorepo-plan.js";
import type { ChangeInput, PlanningServices } from "#src/features/changes/application/planning-services.types.js";
import type { ChangePlan, TestingAgentGuideRefresh } from "#src/features/changes/domain/change-plan.types.js";

const GUIDE_PATH = ".monoatlas/AGENTS.md";
const GUIDE_START = "<!-- monoatlas:generated-testing-guide:start -->";
const GUIDE_END = "<!-- monoatlas:generated-testing-guide:end -->";

interface MigrationChange {
  kind: string;
  migrationChoice?: TestingSystemMigrationChoice;
}

function indexesOf(source: string, marker: string) {
  const indexes: number[] = [];
  let start = 0;
  while (true) {
    const index = source.indexOf(marker, start);
    if (index < 0) return indexes;
    indexes.push(index);
    start = index + marker.length;
  }
}

function generatedGuideBlock(rendered: string, newline: string) {
  const start = rendered.indexOf(GUIDE_START);
  const end = rendered.indexOf(GUIDE_END, start + GUIDE_START.length);
  if (start < 0 || end < 0 || indexesOf(rendered, GUIDE_START).length !== 1 || indexesOf(rendered, GUIDE_END).length !== 1) {
    throw new TypeError("The generated testing guide must contain exactly one complete marker pair.");
  }
  return rendered.slice(start, end + GUIDE_END.length).replaceAll("\n", newline);
}

function refreshGuide(source: string, block: string, newline: string) {
  const starts = indexesOf(source, GUIDE_START);
  const ends = indexesOf(source, GUIDE_END);
  if (starts.length === 0 && ends.length === 0) {
    const prefix = source.length === 0 || source.endsWith("\n") ? source : `${source}${newline}`;
    return { contents: `${prefix}${block}${newline}`, action: "appended" as const };
  }
  if (starts.length !== 1 || ends.length !== 1 || starts[0] >= ends[0]) {
    throw new TypeError(`Resolve the malformed or duplicate generated testing guide markers in ${GUIDE_PATH}; keep one ordered start/end pair.`);
  }
  const afterEnd = ends[0] + GUIDE_END.length;
  const contents = `${source.slice(0, starts[0])}${block}${source.slice(afterEnd)}`;
  return { contents, action: contents === source ? "current" as const : "refreshed" as const };
}

/** Plan a v1/v2 to v3 update and refresh only the marked agent guidance block. */
export function planTestingSystemMigration(input: ChangeInput, operations: PlanningServices): ChangePlan {
  const context = createMonorepoPlanContext(input, operations);
  const change = input.change as MigrationChange;
  assertChangeFields(change, ["kind", "migrationChoice"], ["kind"]);
  if (change.kind !== "migrate-testing-system") throw new TypeError("Expected migrate-testing-system.");
  const source = context.parsed.testingSystem;
  if (!source) throw new TypeError(".monoatlas/config.yaml does not declare testingSystem. Add a complete v1 or v2 testingSystem declaration before migrating.");
  context.observe(".monoatlas/config.yaml");

  const migration = proposeTestingSystemMigration(source, change.migrationChoice ?? "preserve");
  context.target.testingSystem = structuredClone(migration.target) as typeof context.target.testingSystem;

  let agentGuide: TestingAgentGuideRefresh = {
    path: GUIDE_PATH, action: "not-present",
  };
  const guideState = context.observe(GUIDE_PATH);
  if (guideState.kind === "file") {
    try {
      const sourceText = context.read(GUIDE_PATH);
      const newline = sourceText.includes("\r\n") ? "\r\n" : "\n";
      if (!operations.renderTestingGuide) throw new TypeError("Testing guide rendering is unavailable in this planning composition.");
      const block = generatedGuideBlock(operations.renderTestingGuide(migration.target), newline);
      const refreshed = refreshGuide(sourceText, block, newline);
      agentGuide = { path: GUIDE_PATH, action: refreshed.action };
      context.update(GUIDE_PATH, refreshed.contents, "testing-agent-guide-refresh");
    } catch (error) {
      context.block("testing-agent-guide-conflict", GUIDE_PATH, error instanceof Error ? error.message : String(error));
      agentGuide = { path: GUIDE_PATH, action: "blocked" };
    }
  } else if (guideState.kind !== "missing") {
    context.block("testing-agent-guide-unavailable", GUIDE_PATH,
      "Preserve the existing path and make .monoatlas/AGENTS.md a regular file before refreshing generated testing guidance.");
    agentGuide = { path: GUIDE_PATH, action: "blocked" };
  }

  return finishMonorepoPlan(context, {
    change,
    scope: { kind: "repository", path: "." },
    summary: { testingSystemMigration: migration, agentGuide },
    impact: { consumers: [] },
    observation: { entries: [], imports: [], limitations: [], consumers: [], verification: { commands: [] }, manager: null },
    limitations: [], verification: { commands: [] }, limitationsRequireReview: false,
  });
}
