import {
  type TestingSystemModel, type TestingScenarioTarget, inspectTestFile, managedVitestSuiteIds, resolveTestingFileOwner, resolveTestingSystem, resolveVitestPolicy,
} from "#src/features/architecture/index.js";
import { matchesPathGlob } from "#src/features/architecture/primitives.js";
import {
  assertChangeFields, assertRepositoryPath, createMonorepoPlanContext, finishMonorepoPlan,
} from "#src/features/changes/application/monorepo-plan.js";
import type {
  ChangeInput, PlanningServices, ReferencePlan, RepositoryDraft,
} from "#src/features/changes/application/planning-services.types.js";
import type { ChangePlan } from "#src/features/changes/domain/change-plan.types.js";

interface TestingChange {
  kind: string;
  testingSystem: NonNullable<RepositoryDraft["testingSystem"]>;
  classifications: { id: string; path: string; level: "unit" | "integration" | "e2e"; responsibility?: string;
    targets: TestingScenarioTarget[] }[];
}

const LEVELS = new Set(["unit", "integration", "e2e"]);
const SOURCE_EXTENSIONS = /\.(cjs|cts|js|jsx|mjs|mts|ts|tsx|py|cs)$/i;
const existingLevelSuffix = /\.(unit|integration|e2e)\.(?:test|spec)$/i;
const normalizedResponsibility = (value: unknown) => typeof value === "string" && value.length > 0 && !value.includes("\\") &&
  !value.startsWith("/") && value.split("/").every((part) => part && part !== ".." && (part !== "." || value === "."));

function destinationFor(file: string, level: string, language: string) {
  const extension = file.match(SOURCE_EXTENSIONS)?.[0];
  if (!extension) return null;
  const basename = file.slice(file.lastIndexOf("/") + 1, -extension.length);
  if (["python", "csharp"].includes(language)) return `${basename}${extension}`;
  const stem = basename.replace(existingLevelSuffix, "").replace(/\.(?:test|spec)$/i, "");
  return `${stem}.${level}.test${extension}`;
}

function selectedBySuite(file: string, suite: { files: { include: readonly string[]; exclude: readonly string[] } }) {
  return suite.files.include.some((pattern) => matchesPathGlob(file, pattern)) &&
    !suite.files.exclude.some((pattern) => matchesPathGlob(file, pattern));
}

function caseVariantPath(root: string, destination: string, operations: PlanningServices) {
  let parent = ".";
  for (const segment of destination.split("/")) {
    if (operations.observeChangePath(root, parent).kind !== "directory") return null;
    const match = operations.listDirectory(root, parent).find((entry) => entry.name.toLocaleLowerCase("en-US") === segment.toLocaleLowerCase("en-US"));
    if (match && match.name !== segment) return parent === "." ? match.name : `${parent}/${match.name}`;
    parent = parent === "." ? segment : `${parent}/${segment}`;
  }
  return null;
}

/** Produce a reviewable migration from explicit test classifications and a complete testing declaration. */
export function planTestingSystemChange(input: ChangeInput, operations: PlanningServices): ChangePlan {
  const context = createMonorepoPlanContext(input, operations);
  const change = input.change as TestingChange;
  assertChangeFields(change, ["kind", "testingSystem", "classifications"]);
  if (change.kind !== "configure-testing-system") throw new TypeError("Expected configure-testing-system.");
  context.target.testingSystem = structuredClone(change.testingSystem);

  const system: TestingSystemModel = resolveTestingSystem(context.config.model, change.testingSystem);
  const inventory = operations.collectTestingInventory({ root: context.root, owners: system.owners, suites: system.suites,
    ignorePatterns: (context.config.tooling?.ignores as string[] | undefined) ?? [] });
  const candidates = inventory.files.filter((file) => file.candidate || file.discovered);
  const seenIds = new Set();
  const seenPaths = new Set();
  const moves: { id: string; from: string; to: string; suite: string; owner: ReturnType<typeof resolveTestingFileOwner>["owner"] }[] = [];
  const classifications: (TestingChange["classifications"][number] & { physicalOwner: ReturnType<typeof resolveTestingFileOwner>["owner"]; expectedPath: string;
    suite?: string; move: { from: string; to: string } | null })[] = [];

  function classifyCandidates() {
    if (!Array.isArray(change.classifications)) throw new TypeError("classifications must be an array of explicit test classifications.");
    for (const classification of change.classifications) {
      assertChangeFields(classification, ["id", "path", "level", "targets", "responsibility"] , ["id", "path", "level", "targets"]);
      if (!/^[a-z][a-z0-9-]*$/.test(classification.id) || seenIds.has(classification.id)) throw new TypeError("Classification ids must be unique lowercase identifiers.");
      if (!LEVELS.has(classification.level)) throw new TypeError(`Classification ${classification.id} needs a unit, integration, or e2e level.`);
      assertRepositoryPath(classification.path);
      if (seenPaths.has(classification.path)) throw new TypeError(`Path ${classification.path} is classified more than once.`);
      seenIds.add(classification.id); seenPaths.add(classification.path);
      const candidate = candidates.find((file) => file.path === classification.path);
      if (!candidate) { context.block("classification-not-in-inventory", classification.path, "Classifications must reference an inventoried test candidate."); continue; }
      if (!Array.isArray(classification.targets) || !classification.targets.length || classification.targets.some((target) =>
        !target || typeof target.owner !== "string" || Object.keys(target).some((key) => !["owner", "unit", "responsibility"].includes(key)))) {
        context.block("classification-targets-invalid", classification.path, "Declare one or more typed target owner references before planning a move."); continue;
      }
      if (classification.targets.some((target) => {
        const owner = system.owners.find((entry) => entry.owner === target.owner);
        return !owner || (target.unit !== undefined && (typeof target.unit !== "string" || !owner.units.includes(target.unit))) ||
          (target.responsibility !== undefined && !normalizedResponsibility(target.responsibility));
      })) {
        context.block("classification-targets-invalid", classification.path, "Target owners, unit ids, and responsibility paths must resolve within the declared testing system."); continue;
      }
      const ownership = resolveTestingFileOwner(system, classification.path);
      if (ownership.status !== "resolved") {
        context.block("classification-owner-unresolved", classification.path, "The physical owner cannot be resolved uniquely from the declared owner roots."); continue;
      }
      const placement = inspectTestFile(system, { path: classification.path, owner: ownership.owner, level: classification.level,
        targets: classification.targets, responsibility: classification.responsibility ?? null });
      if (!placement.expectedPath || placement.location.status === "unknown-subject") {
        context.block("classification-placement-unresolved", classification.path, "The explicit targets do not resolve to a declared test location."); continue;
      }
      const filename = destinationFor(classification.path, classification.level, candidate.language);
      const destinationDir = "hostSuiteId" in placement.location && placement.location.hostSuiteId && placement.location.status === "matched"
        ? operations.path.dirname(classification.path) : placement.expectedPath;
      const destinationPath = filename ? `${destinationDir}/${filename}` : null;
      const destinationOwnership = destinationPath ? resolveTestingFileOwner(system, destinationPath) : { status: "unmanaged", owner: null };
      const suites = system.suites.filter((suite) => suite.owner === destinationOwnership.owner && suite.kind === classification.level);
      const selectedSuite = destinationOwnership.status === "resolved" ? suites.find((suite) => selectedBySuite(destinationPath!, suite)) : null;
      if (!filename || !selectedSuite) {
        context.task("review-suite-selector", classification.path, "Choose or update the suite selector explicitly; this classification has no matching declared suite destination.");
        classifications.push({ ...classification, physicalOwner: ownership.owner, expectedPath: placement.expectedPath, move: null });
        continue;
      }
      const to = destinationPath!;
      if (to === classification.path) {
        classifications.push({ ...classification, physicalOwner: ownership.owner, expectedPath: placement.expectedPath, move: null });
        continue;
      }
      assertRepositoryPath(to);
      if (to.toLocaleLowerCase("en-US") === classification.path.toLocaleLowerCase("en-US")) {
        context.block("case-only-migration", to, "Case-only moves are refused; choose a distinct destination in a separate reviewed change."); continue;
      }
      const caseVariant = caseVariantPath(context.root, to, operations);
      if (caseVariant) {
        context.block("case-collision", to, `A path differs only by case already exists at ${caseVariant}. Resolve the spelling collision before moving files.`); continue;
      }
      const source = context.observe(classification.path);
      const target = context.observe(to);
      if (source.kind !== "file" || target.kind !== "missing") {
        context.block("migration-path-conflict", to, "A safe move requires an inventoried regular source and an absent destination."); continue;
      }
      context.mkdir(operations.path.dirname(to));
      moves.push({ id: classification.id, from: classification.path, to, suite: selectedSuite.id, owner: ownership.owner });
      classifications.push({ ...classification, physicalOwner: ownership.owner, expectedPath: placement.expectedPath, suite: selectedSuite.id, move: { from: classification.path, to } });
    }
  }
  classifyCandidates();

  for (const file of candidates) if (!seenPaths.has(file.path)) {
    context.task("classify-test-candidate", file.path, "Assign an explicit level, typed targets, and optional responsibility before this candidate can be relocated.");
  }

  let referencePlan: ReferencePlan = { updates: [], blockers: [], limitations: [], entries: [] };
  if (moves.length) {
    const observation = operations.observeMonorepoChange(context.root, context.parsed, {
      scope: { kind: "repository", path: "." }, change: { ...change, files: moves.map(({ from, to }) => ({ from, to })) },
    });
    referencePlan = operations.planMigrationReferences({ root: context.root, config: context.parsed, moves, observation });
    for (const entry of [...observation.entries, ...referencePlan.entries]) context.observed.set(entry.path, entry);
    context.blockers.push(...referencePlan.blockers);
    for (const limitation of referencePlan.limitations ?? []) context.task(limitation.code, limitation.path, limitation.message);
    const updates = new Map(referencePlan.updates.map((entry) => [entry.path, entry]));
    for (const move of moves) {
      const source = context.observe(move.from);
      context.mkdir(operations.path.dirname(move.to));
      const contents = updates.get(move.from)?.contents ?? context.read(move.from);
      context.operations.push({ kind: "move-file", path: move.from, to: move.to, contents,
        sourceFingerprint: source.fingerprint, contentFingerprint: operations.contentFingerprint(contents), automatic: true,
        reason: { code: "testing-system-move" } });
      updates.delete(move.from);
    }
    for (const update of updates.values()) context.update(update.path, update.contents, "testing-system-import-rewrite");
  }

  const previous = context.parsed.testingSystem;
  const previousPolicy = resolveVitestPolicy(previous);
  const nextPolicy = resolveVitestPolicy(system);
  const policyChange = previousPolicy || nextPolicy ? {
    before: previousPolicy, after: nextPolicy,
    previouslyCoveredSuites: previous && previousPolicy ? managedVitestSuiteIds(previous) : [],
    coveredSuites: nextPolicy ? managedVitestSuiteIds(system) : [],
  } : null;
  if (policyChange && (JSON.stringify(previousPolicy) !== JSON.stringify(nextPolicy) ||
    JSON.stringify(policyChange.previouslyCoveredSuites) !== JSON.stringify(policyChange.coveredSuites))) {
    context.task("review-vitest-policy", ".monoatlas/config.yaml",
      "Review the managed Vitest suites affected by the changed execution policy. Run static analysis and collect fresh runner evidence for their required variants.");
  }
  const changedConfig = JSON.stringify(context.target.testingSystem) !== JSON.stringify(context.parsed.testingSystem);
  if (changedConfig) context.target.testingSystem = structuredClone(change.testingSystem);
  context.task("review-testing-discovery", ".monoatlas/config.yaml", "Update runner selectors and configuration, then compare declared files with actual runner discovery before accepting this migration.");
  context.task("review-testing-lifecycle", ".monoatlas/config.yaml", "Review CI commands, coverage inputs and exclusions, snapshots, imported evidence, and pre/post result denominators; no execution evidence is inferred by this plan.");
  for (const issue of inventory.issues) context.task("review-inventory-issue", issue.path ?? ".", `Resolve inventory issue ${issue.code} before relying on repository-wide test coverage.`);

  const scope = { kind: "repository", path: "." };
  return finishMonorepoPlan(context, { change, scope,
    summary: { testingSystem: { before: context.parsed.testingSystem ?? null, after: change.testingSystem },
      ...(policyChange ? { vitestPolicy: policyChange } : {}), classifications, moves },
    impact: { consumers: moves.flatMap(({ from, to }) => [from, to]) },
    limitations: [], verification: { commands: [] } });
}
