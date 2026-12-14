import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, test } from "vitest";
import { readinessRegistryPath } from "../../../scripts/release/baseline-paths.mjs";
import {
  getReadinessBlockers,
  requireReadiness,
  validateEvidenceArtifacts,
  validateReadinessRegistry,
  validateRepositoryReferences,
} from "../../../scripts/release/readiness.mjs";

const registryUrl = new URL(`../../../${readinessRegistryPath}`, import.meta.url);

function loadRegistry() {
  return JSON.parse(fs.readFileSync(registryUrl, "utf8"));
}

function freshProof(result = "passed") {
  return {
    kind: "ci-lane",
    result,
    receipt: "evidence/receipt.json",
    sha256: "f".repeat(64),
    assertion: "The recorded command completed the named assertion for this exact scope.",
    command: "npm run check",
    exitCode: 0,
    commit: "0123456789abcdef0123456789abcdef01234567",
    inputFingerprint: "c".repeat(64),
    recordedAt: "2026-11-02T00:00:00.000Z",
    environment: { os: "linux-x64", runtime: "Node 24.22.0" },
  };
}

const fixtureRoots = [];

function receiptFixture(receipt, baseDirectory = os.tmpdir()) {
  const root = fs.mkdtempSync(path.join(baseDirectory, ".r11-readiness-"));
  fixtureRoots.push(root);
  const filename = path.join(root, "receipt.json");
  fs.writeFileSync(filename, JSON.stringify(receipt));
  return { root, filename, sha256: createHash("sha256").update(fs.readFileSync(filename)).digest("hex") };
}

const laneScripts = {
  "linux-node24": ["check:contract", "check:readiness", "check:distribution", "build:web", "check", "test:acceptance"],
  "linux-node26": ["check:contract", "check:readiness", "check:distribution", "build:web", "test:acceptance -- workspace-graph", "test:acceptance -- beta-pilot"],
  "macos-node24": ["check:contract", "check:readiness", "check:distribution", "build:web", "test:acceptance -- workspace-graph", "test:acceptance -- beta-pilot"],
  "windows-node24": ["check:contract", "check:readiness", "check:distribution", "build:web", "test:acceptance -- workspace-graph", "test:acceptance -- beta-pilot"],
};

function laneFixture(laneId = "linux-node24", { scope, scripts = laneScripts[laneId], activeCommand } = {}) {
  const environment = {
    os: laneId.startsWith("linux-") ? "linux" : laneId.startsWith("macos-") ? "darwin" : "win32",
    arch: "x64",
    runtime: laneId.endsWith("node24") ? "v24.22.1" : "v26.12.1",
  };
  const fixture = receiptFixture({});
  const commands = scripts.map((script) => {
    const log = `${laneId}-${script.replace(" -- ", "-").replaceAll(":", "-")}.log`;
    const bytes = Buffer.from(`completed npm run ${script}\n`);
    fs.writeFileSync(path.join(fixture.root, log), bytes);
    return { command: `npm run ${script}`, exitCode: 0, elapsedMs: 10, log,
      sha256: createHash("sha256").update(bytes).digest("hex") };
  });
  const artifactHashes = { analyzer: "a".repeat(64), cli: "b".repeat(64) };
  const receipt = {
    apiVersion: "monoatlas.r11-receipt/v1", kind: "ci-lane", result: "passed", laneId, laneResult: "passed",
    scope: scope ?? (laneId === "linux-node24" ? "full-check-and-acceptance" : "workspace-and-beta-smoke"),
    commit: "0123456789abcdef0123456789abcdef01234567", inputFingerprint: "c".repeat(64), environment,
    artifacts: Object.entries(artifactHashes).map(([name, sha256]) => ({ name, sha256 })), commands,
    ...(activeCommand === undefined ? {} : { activeCommand }),
  };
  fs.writeFileSync(fixture.filename, JSON.stringify(receipt));
  fixture.sha256 = createHash("sha256").update(fs.readFileSync(fixture.filename)).digest("hex");
  const evidence = {
    ...freshProof(), receipt: "receipt.json", sha256: fixture.sha256, laneId, artifactHashes, environment,
  };
  return { fixture, receipt, owner: { id: laneId, freshEvidence: [evidence] } };
}

afterEach(() => {
  for (const root of fixtureRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function scenarioFixture(overrides = {}) {
  const scenario = {
    id: "S-001",
    assertion: "The configured negative case is detected.",
    expected: ["N"],
    freshEvidence: [],
  };
  const evidence = {
    kind: "ci-lane",
    result: "passed",
    receipt: "receipt.json",
    sha256: "",
    assertion: scenario.assertion,
    command: "node check.mjs",
    exitCode: 0,
    commit: "0123456789abcdef0123456789abcdef01234567",
    inputFingerprint: "c".repeat(64),
    recordedAt: "2026-11-02T00:00:00.000Z",
    environment: { os: "linux-x64", runtime: "v24.22.1" },
    artifactHashes: { report: "a".repeat(64) },
    scenarioId: scenario.id,
    observed: "N",
    ...overrides,
  };
  scenario.freshEvidence = [evidence];
  return { scenario, evidence };
}

describe("R11 readiness registry", () => {
  test("contains each scenario, MUST, and required platform lane exactly once", () => {
    const registry = loadRegistry();
    expect(validateReadinessRegistry(registry)).toEqual([]);
    expect(validateRepositoryReferences(registry, process.cwd())).toEqual([]);
  });

  test("keeps the R12 release candidate outside the R11 gate without treating deferral as a pass", () => {
    const registry = loadRegistry();
    const r11Blockers = getReadinessBlockers(registry);
    const releaseBlockers = getReadinessBlockers(registry, { mode: "release" });
    const r11Gate = requireReadiness(registry);
    const releaseGate = requireReadiness(registry, { mode: "release" });
    expect(registry.scenarios.find(({ id }) => id === "S-163")).toMatchObject({ acceptanceStage: "R12", status: "deferred" });
    expect(r11Blockers.some((item) => item.startsWith("S-163") || item.startsWith("S-164"))).toBe(false);
    expect(r11Blockers).toContain("MUST-12 R11 is history-only");
    expect(r11Blockers.some((item) => item === "MUST-12 R12 is deferred")).toBe(false);
    expect(releaseBlockers).toContain("S-163 is deferred");
    expect(releaseBlockers).toContain("S-164 is deferred");
    expect(releaseBlockers).toContain("MUST-12 R12 is deferred");
    expect(r11Gate.blockers.some((item) => item.startsWith("S-163"))).toBe(false);
    expect(releaseGate.blockers).toContain("S-163 is deferred");
    expect(r11Blockers.some((item) => item.includes("R12-REGISTRY-RELEASE"))).toBe(false);
    expect(registry.triage.find(({ id }) => id === "R12-REGISTRY-RELEASE").status).toBe("accepted");
  });

  test("requires explicit stage deferral and never counts it as passed", () => {
    const registry = loadRegistry();
    const must = registry.musts.find(({ id }) => id === "MUST-12");
    expect(must.acceptanceStages.R11.requirement).toContain("budgets");
    expect(must.acceptanceStages.R12.requirement).toContain("RC artifact");
    expect(validateReadinessRegistry(registry)).toEqual([]);

    delete must.acceptanceStages.R12.deferral;
    expect(validateReadinessRegistry(registry).join("\n"))
      .toContain("MUST-12.R12 deferred status requires an explicit scope rationale");
    must.acceptanceStages.R12.status = "passed";
    expect(validateReadinessRegistry(registry).join("\n"))
      .toContain("MUST-12.R12 is marked passed without fresh passed evidence");
  });

  test("rejects a missing scenario and duplicate scenario IDs", () => {
    const missing = loadRegistry();
    missing.scenarios.pop();
    expect(validateReadinessRegistry(missing).join("\n")).toContain("scenarios is missing S-164");

    const duplicate = loadRegistry();
    duplicate.scenarios[1].id = duplicate.scenarios[0].id;
    const errors = validateReadinessRegistry(duplicate).join("\n");
    expect(errors).toContain("scenarios contains duplicate id S-001");
    expect(errors).toContain("scenarios is missing S-002");
  });

  test("rejects unsafe suite references and invalid historical report identifiers", () => {
    const registry = loadRegistry();
    registry.musts[0].existingSuites[0] = "../outside.mjs";
    registry.sources.historicalReports[0] = "../outside.md";
    const errors = validateReadinessRegistry(registry).join("\n");
    expect(errors).toContain("historicalReports contains an invalid source identifier: ../outside.md");
    expect(errors).toContain("MUST-01.existingSuites contains an unsafe or empty path reference");
  });

  test("does not accept a MUST marked passed without fresh evidence", () => {
    const candidate = loadRegistry();
    candidate.musts[0].status = "passed";
    candidate.musts[0].freshEvidence = [];
    expect(validateReadinessRegistry(candidate).join("\n")).toContain("MUST-01 is marked passed without fresh passed evidence");
    expect(requireReadiness(candidate).ready).toBe(false);
  });

  test("rejects a ready-looking registry when its receipt hash does not match", () => {
    const { scenario, evidence } = scenarioFixture();
    const fixture = receiptFixture({});
    evidence.sha256 = "f".repeat(64);
    expect(validateEvidenceArtifacts({ scenarios: [scenario] }, fixture.root).join("\n"))
      .toContain("evidence receipt hash mismatch");
  });

  test("requires a specific scenario result and accepts the expected negative outcome as passed", () => {
    const { scenario, evidence } = scenarioFixture();
    const receipt = {
      apiVersion: "monoatlas.r11-receipt/v1",
      kind: evidence.kind,
      result: evidence.result,
      commit: evidence.commit,
      inputFingerprint: evidence.inputFingerprint,
      environment: evidence.environment,
      artifacts: [{ name: "report", sha256: evidence.artifactHashes.report }],
      scenarioResults: [{ scenarioId: scenario.id, result: "passed", assertion: scenario.assertion, observed: "N" }],
    };
    const fixture = receiptFixture(receipt);
    evidence.sha256 = fixture.sha256;
    expect(validateEvidenceArtifacts({ scenarios: [scenario] }, fixture.root)).toEqual([]);

    const generic = receiptFixture({ ...receipt, scenarioResults: [] });
    evidence.receipt = "receipt.json";
    evidence.sha256 = generic.sha256;
    expect(validateEvidenceArtifacts({ scenarios: [scenario] }, generic.root).join("\n"))
      .toContain("must contain exactly one scenarioResults entry for S-001");
  });

  test("rejects a synthetic beta receipt relabelled as human-pilot evidence", () => {
    const synthetic = receiptFixture({
      apiVersion: "monoatlas.beta-pilot/v1",
      status: "passed",
      pilots: [{ id: "greenfield", status: "passed" }],
      artifacts: [{ name: "analyzer", sha256: "a".repeat(64) }],
    });
    const pilot = {
      id: "R11-human-pilot",
      participantRole: "developer participating in an adoption pilot",
      scope: "Use existing repository and apply one planned change.",
      freshEvidence: [{
        ...freshProof(),
        kind: "human-pilot",
        receipt: "receipt.json",
        sha256: synthetic.sha256,
        commit: "0123456789abcdef0123456789abcdef01234567",
        inputFingerprint: "c".repeat(64),
        environment: { os: "linux-x64", runtime: "v24.22.1" },
        artifactHashes: { analyzer: "a".repeat(64) },
        tarballHashes: { analyzer: "a".repeat(64), cli: "b".repeat(64) },
      }],
    };
    expect(validateEvidenceArtifacts({ humanPilot: [pilot] }, synthetic.root).join("\n"))
      .toContain("must use monoatlas.r11-receipt/v1");
  });

  test("rejects receipt identity that disagrees with its registry evidence", () => {
    const { scenario, evidence } = scenarioFixture();
    const fixture = receiptFixture({
      apiVersion: "monoatlas.r11-receipt/v1",
      kind: evidence.kind,
      result: evidence.result,
      commit: "f".repeat(40),
      inputFingerprint: evidence.inputFingerprint,
      environment: evidence.environment,
      artifacts: [{ name: "report", sha256: evidence.artifactHashes.report }],
      scenarioResults: [{ scenarioId: scenario.id, result: "passed", assertion: scenario.assertion, observed: "N" }],
    });
    evidence.sha256 = fixture.sha256;
    expect(validateEvidenceArtifacts({ scenarios: [scenario] }, fixture.root).join("\n"))
      .toContain("commit does not match the registry evidence");
  });

  test("rejects a stale input fingerprint only when the readiness gate requests current-input matching", () => {
    const repositoryRoot = process.cwd();
    const candidate = loadRegistry();
    const scenario = candidate.scenarios.find((item) => item.expected.includes("N"));
    const { evidence } = scenarioFixture({ scenarioId: scenario.id, assertion: scenario.assertion });
    evidence.observed = "N";
    scenario.status = "passed";
    scenario.freshEvidence = [evidence];
    const fixture = receiptFixture({
      apiVersion: "monoatlas.r11-receipt/v1",
      kind: evidence.kind,
      result: evidence.result,
      commit: evidence.commit,
      inputFingerprint: evidence.inputFingerprint,
      environment: evidence.environment,
      artifacts: [{ name: "report", sha256: evidence.artifactHashes.report }],
      scenarioResults: [{ scenarioId: scenario.id, result: "passed", assertion: scenario.assertion, observed: "N" }],
    }, repositoryRoot);
    evidence.receipt = path.relative(repositoryRoot, fixture.filename).split(path.sep).join("/");
    evidence.sha256 = fixture.sha256;

    expect(validateReadinessRegistry(candidate)).toEqual([]);
    expect(requireReadiness(candidate, { repositoryRoot }).errors.join("\n")).not.toContain("inputFingerprint is stale");
    expect(requireReadiness(candidate, {
      repositoryRoot,
      expectedInputFingerprint: "d".repeat(64),
    }).errors.join("\n")).toContain("evidence inputFingerprint is stale for the current repository inputs");
  });

  test("accepts a completed full Linux 24 lane with the exact command sequence and hashed logs", () => {
    const { fixture, owner } = laneFixture();
    expect(validateEvidenceArtifacts({ lanes: [owner] }, fixture.root)).toEqual([]);
  });

  test("requires both verified archives for lane completion", () => {
    const { fixture, owner, receipt } = laneFixture();
    receipt.artifacts.pop();
    fs.writeFileSync(fixture.filename, JSON.stringify(receipt));
    delete owner.freshEvidence[0].artifactHashes.cli;
    owner.freshEvidence[0].sha256 = createHash("sha256").update(fs.readFileSync(fixture.filename)).digest("hex");
    expect(validateEvidenceArtifacts({ lanes: [owner] }, fixture.root).join("\n"))
      .toContain("must identify the verified analyzer and CLI archives");
  });

  test("rejects a smoke receipt or command sequence for the full Linux 24 lane", () => {
    const smokeScripts = laneScripts["linux-node26"];
    const { fixture, owner } = laneFixture("linux-node24", { scope: "workspace-and-beta-smoke", scripts: smokeScripts });
    const errors = validateEvidenceArtifacts({ lanes: [owner] }, fixture.root).join("\n");
    expect(errors).toContain("scope does not match the required lane scope full-check-and-acceptance");
    expect(errors).toContain("command 5 must be npm run check in lane order");
  });

  test("rejects unfinished or nonzero lane commands", () => {
    const { fixture, owner, receipt } = laneFixture("linux-node24", { activeCommand: { command: "npm run check" } });
    receipt.commands[0].exitCode = 1;
    fs.writeFileSync(fixture.filename, JSON.stringify(receipt));
    owner.freshEvidence[0].sha256 = createHash("sha256").update(fs.readFileSync(fixture.filename)).digest("hex");
    const errors = validateEvidenceArtifacts({ lanes: [owner] }, fixture.root).join("\n");
    expect(errors).toContain("cannot pass while an activeCommand is recorded");
    expect(errors).toContain("npm run check:contract did not exit with code 0");
  });

  test("rejects unsafe, missing, or hash-drifted lane logs", () => {
    const unsafe = laneFixture();
    unsafe.receipt.commands[0].log = "../outside.log";
    fs.writeFileSync(unsafe.fixture.filename, JSON.stringify(unsafe.receipt));
    unsafe.owner.freshEvidence[0].sha256 = createHash("sha256").update(fs.readFileSync(unsafe.fixture.filename)).digest("hex");
    expect(validateEvidenceArtifacts({ lanes: [unsafe.owner] }, unsafe.fixture.root).join("\n"))
      .toContain("has an unsafe or unexpected log path");

    const missing = laneFixture();
    fs.rmSync(path.join(missing.fixture.root, missing.receipt.commands[0].log));
    expect(validateEvidenceArtifacts({ lanes: [missing.owner] }, missing.fixture.root).join("\n"))
      .toContain("log is missing or unreadable");

    const drifted = laneFixture();
    fs.appendFileSync(path.join(drifted.fixture.root, drifted.receipt.commands[0].log), "changed\n");
    expect(validateEvidenceArtifacts({ lanes: [drifted.owner] }, drifted.fixture.root).join("\n"))
      .toContain("log hash mismatch");
  });

  test("requires a lane receipt to report the required OS and Node major", () => {
    const owner = { id: "macos-node24", freshEvidence: [] };
    const item = {
      kind: "ci-lane", result: "passed", laneId: owner.id, receipt: "receipt.json", sha256: "",
      commit: "0123456789abcdef0123456789abcdef01234567", inputFingerprint: "c".repeat(64),
      environment: { os: "linux-x64", runtime: "v24.22.1" }, artifactHashes: {},
    };
    owner.freshEvidence.push(item);
    const fixture = receiptFixture({
      apiVersion: "monoatlas.r11-receipt/v1", kind: item.kind, result: item.result,
      laneId: owner.id, laneResult: item.result, commit: item.commit,
      inputFingerprint: item.inputFingerprint, environment: item.environment, artifacts: [],
    });
    item.sha256 = fixture.sha256;
    expect(validateEvidenceArtifacts({ lanes: [owner] }, fixture.root).join("\n"))
      .toContain("environment does not satisfy required OS/runtime lane macos-node24");
  });

  test("keeps open blockers and required fixes in the fail-closed result", () => {
    const registry = loadRegistry();
    const blockers = getReadinessBlockers(registry);
    expect(blockers).toContain("R11-BLOCK-PLATFORM-MATRIX is an open blocker");
    expect(blockers).toContain("R11-FIX-SCENARIO-RECEIPTS is an open required-fix");
    expect(requireReadiness(registry).ready).toBe(false);
  });

  test("unsupported evidence cannot close a positive MUST", () => {
    const registry = loadRegistry();
    const must = registry.musts[0];
    must.status = "passed";
    must.freshEvidence = [freshProof("unsupported")];
    expect(validateReadinessRegistry(registry).join("\n")).toContain("MUST-01 is marked passed without fresh passed evidence");
  });
});
