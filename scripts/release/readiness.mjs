import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inputEvidence } from "./input-evidence.mjs";

export const READINESS_SCHEMA = "repoatlas.r11-readiness/v1";
/**
 * Receipt fixture: top-level apiVersion/kind/result/commit/inputFingerprint/environment/artifacts,
 * where artifacts are `{ name, sha256 }`; scenarioResults map scenarioId/result/assertion/observed,
 * mustResults map mustId/result/assertion, lanes add laneId/laneResult, and humanPilot records
 * id/participantRole/participantAttribution/scope/steps/decisions/findings. A local receipt is
 * structured evidence, not a cryptographic proof of authorship.
 */
export const READINESS_RECEIPT_SCHEMA = "repoatlas.r11-receipt/v1";

const SCENARIO_IDS = Array.from({ length: 164 }, (_, index) => `S-${String(index + 1).padStart(3, "0")}`);
const MUST_IDS = Array.from({ length: 12 }, (_, index) => `MUST-${String(index + 1).padStart(2, "0")}`);
const REQUIRED_LANES = ["linux-node22", "linux-node24", "linux-node26", "macos-node24", "windows-node24"];
const REQUIRED_LANE_COMMANDS = {
  "linux-node22": ["check:contract", "check:readiness", "build:web", "test:acceptance:workspace-graph", "test:acceptance:beta"],
  "linux-node24": ["check:contract", "check:readiness", "build:web", "check", "test:acceptance"],
  "linux-node26": ["check:contract", "check:readiness", "build:web", "test:acceptance:workspace-graph", "test:acceptance:beta"],
  "macos-node24": ["check:contract", "check:readiness", "build:web", "test:acceptance:workspace-graph", "test:acceptance:beta"],
  "windows-node24": ["check:contract", "check:readiness", "build:web", "test:acceptance:workspace-graph", "test:acceptance:beta"],
};
const laneScope = (laneId) => laneId === "linux-node24" ? "full-check-and-acceptance" : "workspace-and-beta-smoke";
const REQUIRED_SOURCE_DOCUMENTS = [
  "docs/plans/monorepo-1.0.0/07-macierz-scenariuszy.md",
  "docs/plans/monorepo-1.0.0/09-testy-ci-release.md",
  "docs/plans/monorepo-1.0.0/implementation/r0-support-and-release.md",
];
const REQUIRED_TRIAGE_IDS = [
  "R11-BLOCK-PLATFORM-MATRIX",
  "R11-BLOCK-CLEAN-CLONE",
  "R11-BLOCK-HUMAN-PILOT",
  "R11-FIX-SCENARIO-RECEIPTS",
  "R12-REGISTRY-RELEASE",
];
const EXPECTED_RESULTS = new Set(["P", "N", "U", "E"]);
const EVIDENCE_RESULTS = new Set(["passed", "failed", "unknown", "error", "unsupported"]);
const EVIDENCE_KINDS = new Set(["ci-lane", "installed-consumer", "human-pilot", "release-smoke"]);
const TRIAGE_KINDS = new Set(["blocker", "required-fix", "deferred"]);
const TRIAGE_STATES = new Set(["open", "closed", "accepted"]);

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function sameRecord(left, right) {
  if (!isRecord(left) || !isRecord(right)) return false;
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return leftKeys.length === rightKeys.length && leftKeys.every((key, index) =>
    key === rightKeys[index] && JSON.stringify(left[key]) === JSON.stringify(right[key]));
}

function isRepositoryReference(value) {
  return isNonEmptyString(value) && !path.posix.isAbsolute(value)
    && !value.split("/").some((segment) => segment === ".." || segment === "");
}

function exactIds(items, expectedIds, label, errors) {
  if (!Array.isArray(items)) {
    errors.push(`${label} must be an array`);
    return;
  }
  const ids = items.map((item) => item?.id);
  const seen = new Set();
  for (const id of ids) {
    if (!isNonEmptyString(id)) errors.push(`${label} contains an item without an id`);
    else if (seen.has(id)) errors.push(`${label} contains duplicate id ${id}`);
    else seen.add(id);
  }
  for (const id of expectedIds) if (!seen.has(id)) errors.push(`${label} is missing ${id}`);
  for (const id of seen) if (!expectedIds.includes(id)) errors.push(`${label} has unknown id ${id}`);
}

function validateEvidence(evidence, label, errors) {
  if (!Array.isArray(evidence)) {
    errors.push(`${label}.freshEvidence must be an array`);
    return;
  }
  for (const [index, item] of evidence.entries()) {
    const prefix = `${label}.freshEvidence[${index}]`;
    if (!isRecord(item)) {
      errors.push(`${prefix} must be an object`);
      continue;
    }
    if (!EVIDENCE_KINDS.has(item.kind)) errors.push(`${prefix}.kind must identify the evidence type`);
    if (REQUIRED_LANES.includes(label) && (item.kind !== "ci-lane" || item.laneId !== label)) {
      errors.push(`${prefix} must identify the matching ci-lane ${label}`);
    }
    if (!EVIDENCE_RESULTS.has(item.result)) errors.push(`${prefix}.result must be passed, failed, unknown, error, or unsupported`);
    if (!isNonEmptyString(item.receipt)) errors.push(`${prefix}.receipt must name an evidence artifact`);
    if (!/^[a-f0-9]{64}$/.test(item.sha256 ?? "")) errors.push(`${prefix}.sha256 must be a lowercase SHA-256`);
    if (!isNonEmptyString(item.assertion)) errors.push(`${prefix}.assertion must state the checked assertion`);
    if (!isNonEmptyString(item.command)) errors.push(`${prefix}.command must record the actual command`);
    if (!Number.isInteger(item.exitCode)) errors.push(`${prefix}.exitCode must record the actual exit code`);
    if (!/^[a-f0-9]{40}$/.test(item.commit ?? "")) errors.push(`${prefix}.commit must be the full tested git revision`);
    if (!/^[a-f0-9]{64}$/.test(item.inputFingerprint ?? "")) errors.push(`${prefix}.inputFingerprint must be a SHA-256 of the tested inputs`);
    if (!isNonEmptyString(item.recordedAt) || Number.isNaN(Date.parse(item.recordedAt))) {
      errors.push(`${prefix}.recordedAt must be an ISO-compatible evidence timestamp`);
    }
    if (!isRecord(item.environment) || !isNonEmptyString(item.environment.os)
      || !isNonEmptyString(item.environment.runtime)) {
      errors.push(`${prefix}.environment must record os and runtime`);
    }
    if (["installed-consumer", "human-pilot", "release-smoke"].includes(item.kind)) {
      if (!isRecord(item.tarballHashes)
        || !/^[a-f0-9]{64}$/.test(item.tarballHashes.analyzer ?? "")
        || !/^[a-f0-9]{64}$/.test(item.tarballHashes.cli ?? "")) {
        errors.push(`${prefix}.tarballHashes must record analyzer and CLI SHA-256 values`);
      }
    }
    if (item.result === "passed" && item.exitCode !== 0) errors.push(`${prefix} cannot pass with a non-zero exitCode`);
    if (!isRecord(item.artifactHashes) || Object.values(item.artifactHashes).some((sha256) => !/^[a-f0-9]{64}$/.test(sha256 ?? ""))) {
      errors.push(`${prefix}.artifactHashes must map artifact names to lowercase SHA-256 values`);
    }
  }
}

export function validateReadinessRegistry(registry) {
  const errors = [];
  if (!isRecord(registry)) return ["registry must be an object"];
  if (registry.schema !== READINESS_SCHEMA) errors.push(`schema must be ${READINESS_SCHEMA}`);

  if (!Array.isArray(registry.sourceDocuments)) errors.push("sourceDocuments must be an array");
  else {
    const sourceDocuments = new Set(registry.sourceDocuments);
    if (sourceDocuments.size !== registry.sourceDocuments.length) errors.push("sourceDocuments contains duplicate references");
    for (const reference of REQUIRED_SOURCE_DOCUMENTS) if (!sourceDocuments.has(reference)) {
      errors.push(`sourceDocuments is missing ${reference}`);
    }
    for (const reference of sourceDocuments) if (!isRepositoryReference(reference)) {
      errors.push(`sourceDocuments contains an unsafe path reference: ${reference}`);
    }
  }

  const sourceIds = new Set((registry.sources?.historicalReports ?? []).map((source) => source?.id));
  if (!Array.isArray(registry.sources?.historicalReports)) errors.push("sources.historicalReports must be an array");
  else {
    const seen = new Set();
    for (const source of registry.sources.historicalReports) {
      if (!isRecord(source) || !isNonEmptyString(source.id) || !isNonEmptyString(source.path)) {
        errors.push("historicalReports entries require id and path");
      } else if (!isRepositoryReference(source.path)) {
        errors.push(`historicalReports path must be a safe repository-relative path: ${source.path}`);
      } else if (seen.has(source.id)) errors.push(`historicalReports contains duplicate id ${source.id}`);
      else seen.add(source.id);
    }
  }

  exactIds(registry.scenarios, SCENARIO_IDS, "scenarios", errors);
  for (const scenario of registry.scenarios ?? []) {
    const label = scenario?.id ?? "scenario";
    if (!isNonEmptyString(scenario.title)) errors.push(`${label}.title is required`);
    if (!Array.isArray(scenario.expected) || scenario.expected.length === 0
      || scenario.expected.some((result) => !EXPECTED_RESULTS.has(result))) {
      errors.push(`${label}.expected must contain one or more of P/N/U/E`);
    }
    if (!new Set(["pending", "history-only", "passed", "failed", "unknown", "error", "unsupported", "deferred"]).has(scenario.status)) {
      errors.push(`${label}.status is invalid`);
    }
    if (!new Set(["R11", "R12"]).has(scenario.acceptanceStage)) errors.push(`${label}.acceptanceStage must be R11 or R12`);
    if (scenario.status === "deferred" && !isNonEmptyString(scenario.deferral)) errors.push(`${label}.deferred requires an explicit scope rationale`);
    if (!sourceIds.has(scenario.historicalReport)) errors.push(`${label}.historicalReport references unknown source ${scenario.historicalReport}`);
    if (!isNonEmptyString(scenario.historicalEvidence)) errors.push(`${label}.historicalEvidence must state the old evidence and its limit`);
    if (!isNonEmptyString(scenario.assertion)) errors.push(`${label}.assertion must state the R11 acceptance boundary`);
    validateEvidence(scenario.freshEvidence, label, errors);
    for (const [index, item] of (scenario.freshEvidence ?? []).entries()) {
      if (item?.scenarioId !== scenario.id) errors.push(`${label}.freshEvidence[${index}].scenarioId must be ${scenario.id}`);
      if (item?.assertion !== scenario.assertion) errors.push(`${label}.freshEvidence[${index}].assertion must match the scenario assertion`);
      if (!EXPECTED_RESULTS.has(item?.observed)
        || (item?.result === "passed" && !scenario.expected?.includes(item.observed))) {
        errors.push(`${label}.freshEvidence[${index}].observed must be a valid P/N/U/E outcome and a passed assertion must match the expected outcome`);
      }
    }
    if (scenario.status === "passed" && !(scenario.freshEvidence ?? []).some((item) => item.result === "passed")) {
      errors.push(`${label} is marked passed without fresh passed evidence`);
    }
  }

  exactIds(registry.musts, MUST_IDS, "musts", errors);
  for (const must of registry.musts ?? []) {
    const label = must?.id ?? "MUST";
    if (!isNonEmptyString(must.title) || !isNonEmptyString(must.requirement)) errors.push(`${label} requires title and requirement`);
    if (!Array.isArray(must.scenarios) || must.scenarios.length === 0) errors.push(`${label}.scenarios must reference at least one S-*`);
    else for (const id of must.scenarios) if (!SCENARIO_IDS.includes(id)) errors.push(`${label} references unknown scenario ${id}`);
    if (!Array.isArray(must.existingSuites) || must.existingSuites.length === 0) errors.push(`${label}.existingSuites must map existing suites or documents`);
    else for (const reference of must.existingSuites) if (!isRepositoryReference(reference)) {
      errors.push(`${label}.existingSuites contains an unsafe or empty path reference`);
    }
    if (!isNonEmptyString(must.gap)) errors.push(`${label}.gap must describe remaining evidence`);
    if (must.id === "MUST-12") {
      if (!isRecord(must.acceptanceStages) || !isRecord(must.acceptanceStages.R11) || !isRecord(must.acceptanceStages.R12)) {
        errors.push(`${label}.acceptanceStages must define R11 and R12 separately`);
      } else {
        for (const stage of ["R11", "R12"]) {
          const stageRecord = must.acceptanceStages[stage];
          if (!isNonEmptyString(stageRecord.requirement)) errors.push(`${label}.${stage}.requirement is required`);
          if (!new Set(["pending", "history-only", "passed", "failed", "unknown", "error", ...(stage === "R12" ? ["deferred"] : [])]).has(stageRecord.status)) {
            errors.push(`${label}.${stage}.status is invalid`);
          }
          validateEvidence(stageRecord.freshEvidence, `${label}.${stage}`, errors);
          if (stageRecord.status === "passed" && !(stageRecord.freshEvidence ?? []).some((item) => item.result === "passed")) {
            errors.push(`${label}.${stage} is marked passed without fresh passed evidence`);
          }
          if (stage === "R12" && stageRecord.status === "deferred" && !isNonEmptyString(stageRecord.deferral)) {
            errors.push(`${label}.R12 deferred status requires an explicit scope rationale`);
          }
        }
      }
    } else {
      if (!new Set(["pending", "history-only", "passed", "failed", "unknown", "error"]).has(must.status)) errors.push(`${label}.status is invalid`);
      validateEvidence(must.freshEvidence, label, errors);
      if (must.status === "passed") {
        const proof = (must.freshEvidence ?? []).filter((item) => item.result === "passed");
        if (proof.length === 0) errors.push(`${label} is marked passed without fresh passed evidence`);
      }
    }
  }

  const laneIds = (registry.lanes ?? []).map((lane) => lane?.id);
  exactIds(registry.lanes, REQUIRED_LANES, "lanes", errors);
  for (const lane of registry.lanes ?? []) {
    if (!isNonEmptyString(lane.scope)) errors.push(`${lane.id}.scope is required`);
    if (!new Set(["pending", "passed", "failed", "unknown", "error"]).has(lane.status)) errors.push(`${lane.id}.status is invalid`);
    validateEvidence(lane.freshEvidence, lane.id, errors);
    if (lane.status === "passed" && !(lane.freshEvidence ?? []).some((item) => item.result === "passed")) {
      errors.push(`${lane.id} is marked passed without fresh passed evidence`);
    }
  }

  if (!Array.isArray(registry.humanPilot)) errors.push("humanPilot must be an array");
  else {
    if (registry.humanPilot.length !== 1 || registry.humanPilot[0]?.id !== "R11-human-pilot") {
      errors.push("humanPilot must contain the required R11-human-pilot entry");
    }
    for (const [index, item] of registry.humanPilot.entries()) {
      const label = `humanPilot[${index}]`;
      if (!isRecord(item) || !isNonEmptyString(item.participantRole) || !isNonEmptyString(item.scope)) errors.push(`${label} requires participantRole and scope`);
      if (item?.status !== "pending" && item?.status !== "complete") errors.push(`${label}.status must be pending or complete`);
      validateEvidence(item?.freshEvidence, label, errors);
      if (item?.status === "complete" && !(item.freshEvidence ?? []).some((proof) => proof.kind === "human-pilot" && proof.result === "passed")) {
        errors.push(`${label} is complete without fresh passed human-pilot evidence`);
      }
    }
  }

  if (!Array.isArray(registry.triage)) errors.push("triage must be an array");
  else {
    const seen = new Set();
    for (const item of registry.triage) {
      if (!isRecord(item) || !isNonEmptyString(item.id)) {
        errors.push("triage entries require an id");
        continue;
      }
      if (seen.has(item.id)) errors.push(`triage contains duplicate id ${item.id}`);
      seen.add(item.id);
      if (!TRIAGE_KINDS.has(item.kind)) errors.push(`${item.id}.kind is invalid`);
      if (!TRIAGE_STATES.has(item.status)) errors.push(`${item.id}.status is invalid`);
      if (!isNonEmptyString(item.description)) errors.push(`${item.id}.description is required`);
      if (item.kind !== "deferred" && item.status === "accepted") errors.push(`${item.id}: only deferred items may be accepted`);
      if (item.kind === "deferred" && item.status === "accepted" && !isNonEmptyString(item.acceptance)) {
        errors.push(`${item.id}: accepted deferrals require an explicit acceptance rationale`);
      }
    }
    for (const id of REQUIRED_TRIAGE_IDS) if (!seen.has(id)) errors.push(`triage is missing required item ${id}`);
  }

  if (laneIds.length !== REQUIRED_LANES.length) errors.push("required lane matrix is incomplete");
  return errors;
}

export function getReadinessBlockers(registry, { mode = "r11" } = {}) {
  const blockers = [];
  for (const scenario of registry.scenarios ?? []) {
    if (mode === "r11" && scenario.acceptanceStage === "R12") continue;
    if (scenario.status !== "passed") blockers.push(`${scenario.id} is ${scenario.status}`);
  }
  for (const must of registry.musts ?? []) {
    if (must.id === "MUST-12" && isRecord(must.acceptanceStages)) {
      const stages = mode === "release" ? ["R11", "R12"] : ["R11"];
      for (const stage of stages) {
        const status = must.acceptanceStages[stage]?.status ?? "pending";
        if (status !== "passed") blockers.push(`${must.id} ${stage} is ${status}`);
      }
    } else if (must.status !== "passed") blockers.push(`${must.id} is ${must.status}`);
  }
  for (const lane of registry.lanes ?? []) if (lane.status !== "passed") blockers.push(`${lane.id} is ${lane.status}`);
  for (const pilot of registry.humanPilot ?? []) if (pilot.status !== "complete") blockers.push(`human pilot is ${pilot.status}`);
  for (const item of registry.triage ?? []) {
    if ((item.kind === "blocker" || item.kind === "required-fix") && item.status === "open") blockers.push(`${item.id} is an open ${item.kind}`);
    if (item.kind === "deferred" && item.status === "open") blockers.push(`${item.id} is deferred without acceptance`);
  }
  return blockers;
}

export function validateEvidenceArtifacts(registry, repositoryRoot, { mode = "release", expectedInputFingerprint } = {}) {
  const errors = [];
  const scenarios = (registry.scenarios ?? []).filter((item) => mode === "release" || item.acceptanceStage !== "R12");
  const mustEvidence = (registry.musts ?? []).flatMap((owner) => {
    if (owner.id === "MUST-12" && isRecord(owner.acceptanceStages)) {
      const stages = mode === "release" ? ["R11", "R12"] : ["R11"];
      return stages.flatMap((stage) => (owner.acceptanceStages[stage]?.freshEvidence ?? [])
        .map((item) => ({ item, owner, type: "must" })));
    }
    return (owner.freshEvidence ?? []).map((item) => ({ item, owner, type: "must" }));
  });
  const allEvidence = [
    ...scenarios.flatMap((owner) => (owner.freshEvidence ?? []).map((item) => ({ item, owner, type: "scenario" }))),
    ...mustEvidence,
    ...(registry.lanes ?? []).flatMap((owner) => (owner.freshEvidence ?? []).map((item) => ({ item, owner, type: "lane" }))),
    ...(registry.humanPilot ?? []).flatMap((owner) => (owner.freshEvidence ?? []).map((item) => ({ item, owner, type: "human-pilot" }))),
  ];
  for (const { item, owner, type } of allEvidence) {
    if (expectedInputFingerprint && item.inputFingerprint !== expectedInputFingerprint) {
      errors.push(`${owner.id} evidence inputFingerprint is stale for the current repository inputs`);
    }
    const artifactPath = path.resolve(repositoryRoot, item.receipt);
    const relativePath = path.relative(repositoryRoot, artifactPath);
    if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
      errors.push(`evidence receipt escapes repository: ${item.receipt}`);
      continue;
    }
    let bytes;
    try {
      bytes = fs.readFileSync(artifactPath);
    } catch {
      errors.push(`evidence receipt is missing or unreadable: ${item.receipt}`);
      continue;
    }
    const actualHash = createHash("sha256").update(bytes).digest("hex");
    if (actualHash !== item.sha256) errors.push(`evidence receipt hash mismatch: ${item.receipt}`);
    let receipt;
    try {
      receipt = JSON.parse(bytes.toString("utf8"));
    } catch {
      errors.push(`evidence receipt is not valid JSON: ${item.receipt}`);
      continue;
    }
    const label = `${owner.id} receipt ${item.receipt}`;
    if (!isRecord(receipt) || receipt.apiVersion !== READINESS_RECEIPT_SCHEMA) {
      errors.push(`${label} must use ${READINESS_RECEIPT_SCHEMA}`);
      continue;
    }
    if (receipt.kind !== item.kind) errors.push(`${label} kind does not match the registry evidence`);
    if (receipt.result !== item.result) errors.push(`${label} result does not match the registry evidence`);
    if (receipt.commit !== item.commit) errors.push(`${label} commit does not match the registry evidence`);
    if (receipt.inputFingerprint !== item.inputFingerprint) errors.push(`${label} inputFingerprint does not match the registry evidence`);
    if (!sameRecord(receipt.environment, item.environment)) errors.push(`${label} environment does not match the registry evidence`);
    if (!Array.isArray(receipt.artifacts)) errors.push(`${label} artifacts must be an array`);
    const artifactHashes = {};
    for (const artifact of (Array.isArray(receipt.artifacts) ? receipt.artifacts : [])) {
      if (!isRecord(artifact) || !isNonEmptyString(artifact.name) || !/^[a-f0-9]{64}$/.test(artifact.sha256 ?? "")) {
        errors.push(`${label} artifacts require a name and lowercase SHA-256`);
      } else if (Object.hasOwn(artifactHashes, artifact.name)) {
        errors.push(`${label} contains duplicate artifact ${artifact.name}`);
      } else artifactHashes[artifact.name] = artifact.sha256;
    }
    if (!sameRecord(artifactHashes, item.artifactHashes)) {
      errors.push(`${label} artifact SHA-256 values do not match the registry evidence`);
    }
    if (item.tarballHashes && !sameRecord(item.tarballHashes, {
      analyzer: artifactHashes.analyzer, cli: artifactHashes.cli,
    })) errors.push(`${label} analyzer/CLI tarball hashes do not match its artifacts`);

    if (type === "scenario") {
      const matches = (Array.isArray(receipt.scenarioResults) ? receipt.scenarioResults : [])
        .filter((result) => result?.scenarioId === owner.id);
      if (matches.length !== 1) errors.push(`${label} must contain exactly one scenarioResults entry for ${owner.id}`);
      else {
        const result = matches[0];
        if (result.result !== item.result) errors.push(`${label} scenario result does not match the registry evidence`);
        if (result.assertion !== item.assertion || result.assertion !== owner.assertion) errors.push(`${label} scenario assertion does not match ${owner.id}`);
        if (!EXPECTED_RESULTS.has(result.observed) || result.observed !== item.observed
          || (item.result === "passed" && !owner.expected?.includes(result.observed))) {
          errors.push(`${label} observed outcome does not match ${owner.id} expected P/N/U/E and registry evidence`);
        }
      }
    } else if (type === "must") {
      const matches = (Array.isArray(receipt.mustResults) ? receipt.mustResults : [])
        .filter((result) => result?.mustId === owner.id);
      if (matches.length !== 1) errors.push(`${label} must contain exactly one mustResults entry for ${owner.id}`);
      else if (matches[0].result !== item.result || matches[0].assertion !== item.assertion) {
        errors.push(`${label} MUST result/assertion does not match ${owner.id}`);
      }
    } else if (type === "lane") {
      if (receipt.laneId !== owner.id || item.laneId !== owner.id) errors.push(`${label} must identify the actual lane ${owner.id}`);
      if (receipt.laneResult !== item.result) errors.push(`${label} lane result does not match the registry evidence`);
      if (receipt.scope !== laneScope(owner.id)) errors.push(`${label} scope does not match the required lane scope ${laneScope(owner.id)}`);
      if (Object.hasOwn(receipt, "activeCommand")) errors.push(`${label} cannot pass while an activeCommand is recorded`);
      const requiredCommands = REQUIRED_LANE_COMMANDS[owner.id] ?? [];
      if (!Array.isArray(receipt.commands) || receipt.commands.length !== requiredCommands.length) {
        errors.push(`${label} must contain the exact completed command sequence for ${owner.id}`);
      } else {
        for (const [index, script] of requiredCommands.entries()) {
          const command = receipt.commands[index];
          const expectedCommand = `npm run ${script}`;
          const expectedLog = `${owner.id}-${script.replaceAll(":", "-")}.log`;
          if (!isRecord(command) || command.command !== expectedCommand) {
            errors.push(`${label} command ${index + 1} must be ${expectedCommand} in lane order`);
            continue;
          }
          if (command.exitCode !== 0) errors.push(`${label} command ${expectedCommand} did not exit with code 0`);
          if (typeof command.log !== "string" || path.isAbsolute(command.log)
            || command.log.includes("/") || command.log.includes("\\") || command.log !== expectedLog) {
            errors.push(`${label} command ${expectedCommand} has an unsafe or unexpected log path`);
            continue;
          }
          if (!/^[a-f0-9]{64}$/.test(command.sha256 ?? "")) {
            errors.push(`${label} command ${expectedCommand} must record a lowercase SHA-256 log hash`);
            continue;
          }
          const logPath = path.resolve(path.dirname(artifactPath), command.log);
          const relativeLogPath = path.relative(path.dirname(artifactPath), logPath);
          if (relativeLogPath.startsWith("..") || path.isAbsolute(relativeLogPath)) {
            errors.push(`${label} command ${expectedCommand} log escapes the receipt directory`);
            continue;
          }
          let logBytes;
          try {
            const logStat = fs.lstatSync(logPath);
            if (!logStat.isFile() || logStat.isSymbolicLink()) {
              errors.push(`${label} command ${expectedCommand} log must be a regular file`);
              continue;
            }
            logBytes = fs.readFileSync(logPath);
          } catch {
            errors.push(`${label} command ${expectedCommand} log is missing or unreadable`);
            continue;
          }
          const logHash = createHash("sha256").update(logBytes).digest("hex");
          if (logHash !== command.sha256) errors.push(`${label} command ${expectedCommand} log hash mismatch`);
        }
      }
      const required = /node(\d+)/.exec(owner.id);
      const runtimeMajor = /(?:node\s*)?v?(\d+)(?:\.|$)/i.exec(receipt.environment?.runtime ?? "")?.[1];
      const osMatches = owner.id.startsWith("linux-") ? /^linux(?:-|$)/i.test(receipt.environment?.os ?? "")
        : owner.id.startsWith("macos-") ? /^(?:darwin|macos)(?:-|$)/i.test(receipt.environment?.os ?? "")
          : /^win(?:32|dows)(?:-|$)/i.test(receipt.environment?.os ?? "");
      if (!required || runtimeMajor !== required[1] || !osMatches) errors.push(`${label} environment does not satisfy required OS/runtime lane ${owner.id}`);
    } else {
      const pilot = receipt.humanPilot;
      if (item.kind !== "human-pilot" || !isRecord(pilot) || pilot.id !== owner.id
        || pilot.participantRole !== owner.participantRole || !isNonEmptyString(pilot.participantAttribution)
        || pilot.scope !== owner.scope || !Array.isArray(pilot.steps) || pilot.steps.length === 0
        || pilot.steps.some((step) => !isNonEmptyString(step))
        || !Array.isArray(pilot.decisions) || pilot.decisions.length === 0
        || pilot.decisions.some((decision) => !isNonEmptyString(decision))
        || !Array.isArray(pilot.findings) || pilot.findings.length === 0
        || pilot.findings.some((finding) => !isNonEmptyString(finding))) {
        errors.push(`${label} must contain an attributed human-pilot record with matching role/scope, steps, decisions, and findings`);
      }
      // Local receipt metadata documents a human's participation; it cannot cryptographically prove who authored it.
    }
  }
  return errors;
}

export function validateRepositoryReferences(registry, repositoryRoot) {
  const references = [
    ...(registry.sourceDocuments ?? []),
    ...(registry.sources?.historicalReports ?? []).map((source) => source.path),
    ...(registry.musts ?? []).flatMap((must) => must.existingSuites ?? []),
  ];
  const errors = [];
  for (const reference of references) {
    if (!isRepositoryReference(reference)) {
      errors.push(`unsafe repository reference: ${reference}`);
      continue;
    }
    const resolved = path.resolve(repositoryRoot, reference);
    const relativePath = path.relative(repositoryRoot, resolved);
    if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
      errors.push(`repository reference escapes root: ${reference}`);
      continue;
    }
    try {
      if (!fs.statSync(resolved).isFile()) errors.push(`repository reference is not a file: ${reference}`);
    } catch {
      errors.push(`repository reference does not exist: ${reference}`);
    }
  }
  return errors;
}

export function requireReadiness(registry, { repositoryRoot = process.cwd(), mode = "r11", expectedInputFingerprint } = {}) {
  if (!new Set(["r11", "release"]).has(mode)) throw new TypeError(`Unsupported readiness mode: ${mode}`);
  const errors = [...validateReadinessRegistry(registry), ...validateRepositoryReferences(registry, repositoryRoot)];
  if (expectedInputFingerprint !== undefined && !/^[a-f0-9]{64}$/.test(expectedInputFingerprint)) {
    errors.push("expectedInputFingerprint must be a lowercase SHA-256");
  }
  if (errors.length > 0) return { ready: false, errors, blockers: [] };
  const artifactErrors = validateEvidenceArtifacts(registry, repositoryRoot, { mode, expectedInputFingerprint });
  const blockers = getReadinessBlockers(registry, { mode });
  return { ready: artifactErrors.length === 0 && blockers.length === 0, errors: artifactErrors, blockers };
}

function runCli() {
  const args = process.argv.slice(2);
  const unknown = args.filter((arg) => !["--require-ready", "--require-release"].includes(arg));
  if (unknown.length > 0) {
    console.error(`Unknown readiness option: ${unknown[0]}`);
    process.exitCode = 2;
    return;
  }
  if (args.includes("--require-ready") && args.includes("--require-release")) {
    console.error("Choose only one of --require-ready or --require-release.");
    process.exitCode = 2;
    return;
  }
  const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
  const registryPath = path.join(repositoryRoot, "docs/plans/monorepo-1.0.0/implementation/r11-readiness.json");
  let registry;
  try {
    registry = JSON.parse(fs.readFileSync(registryPath, "utf8"));
  } catch (error) {
    console.error(`Unable to read R11 readiness registry: ${error.message}`);
    process.exitCode = 1;
    return;
  }
  const errors = [...validateReadinessRegistry(registry), ...validateRepositoryReferences(registry, repositoryRoot)];
  if (errors.length > 0) {
    for (const error of errors) console.error(`INVALID: ${error}`);
    process.exitCode = 1;
    return;
  }
  if (!args.includes("--require-ready") && !args.includes("--require-release")) {
    console.log(`R11 readiness registry is structurally valid: ${registry.scenarios.length} scenarios, ${registry.musts.length} MUSTs, ${registry.lanes.length} required lanes.`);
    return;
  }
  const mode = args.includes("--require-release") ? "release" : "r11";
  let expectedInputFingerprint;
  try {
    expectedInputFingerprint = inputEvidence(repositoryRoot).inputFingerprint;
  } catch (error) {
    console.error(`Unable to compute current repository input fingerprint: ${error.message}`);
    process.exitCode = 1;
    return;
  }
  const result = requireReadiness(registry, { repositoryRoot, mode, expectedInputFingerprint });
  for (const error of result.errors) console.error(`INVALID EVIDENCE: ${error}`);
  const counts = {
    scenarios: registry.scenarios.filter((item) => (mode === "release" || item.acceptanceStage !== "R12") && item.status !== "passed").length,
    musts: mode === "release"
      ? registry.musts.filter((item) => item.status !== "passed" || (item.id === "MUST-12" && ["R11", "R12"].some((stage) => item.acceptanceStages?.[stage]?.status !== "passed"))).length
      : registry.musts.filter((item) => item.id === "MUST-12"
        ? item.acceptanceStages?.R11?.status !== "passed" : item.status !== "passed").length,
    lanes: registry.lanes.filter((item) => item.status !== "passed").length,
    pilots: registry.humanPilot.filter((item) => item.status !== "complete").length,
  };
  console.error(`NOT READY: ${counts.scenarios} scenarios, ${counts.musts} MUSTs, ${counts.lanes} lanes, ${counts.pilots} human pilots remain incomplete for ${mode === "release" ? "1.0 release" : "R11"}.`);
  for (const blocker of result.blockers.filter((item) => item.includes("open blocker") || item.includes("open required-fix"))) {
    console.error(`NOT READY: ${blocker}`);
  }
  if (!result.ready) {
    console.error(`${mode === "release" ? "1.0 release" : "R11"} is not ready (${result.blockers.length} open requirements).`);
    process.exitCode = 1;
    return;
  }
  console.log(`${mode === "release" ? "1.0 release" : "R11"} readiness evidence is complete.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) runCli();
