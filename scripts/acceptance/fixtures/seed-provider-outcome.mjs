import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const sourceFile = /\.(?:[cm]?[jt]sx?)$/i;
const starterReasons = new Set(["active-responsibility", "selected-starter", "feature-entrypoint"]);

function isCommentOnly(contents) {
  return contents
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .trim() === "";
}

function absoluteProjectionPath(root, relativePath) {
  assert.equal(typeof relativePath, "string");
  const segments = relativePath.replaceAll("\\", "/").split("/");
  assert.ok(relativePath.length > 0 && !path.isAbsolute(relativePath) && !segments.includes(".."),
    `generated source path must stay inside its consumer: ${relativePath}`);
  const absolutePath = path.resolve(root, ...segments);
  const relativeToRoot = path.relative(path.resolve(root), absolutePath);
  assert.ok(relativeToRoot && relativeToRoot !== ".." && !relativeToRoot.startsWith(`..${path.sep}`) && !path.isAbsolute(relativeToRoot),
    `generated source path must stay inside its consumer: ${relativePath}`);
  return absolutePath;
}

function currentContents(root, relativePath) {
  const absolutePath = absoluteProjectionPath(root, relativePath);
  try {
    if (!fs.lstatSync(absolutePath).isFile()) return null;
    return fs.readFileSync(absolutePath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return null;
    throw error;
  }
}

function commentOnlyCandidates({ projections, operations }) {
  const candidates = new Map();
  for (const projection of projections) {
    assert.ok(Array.isArray(projection), "seed projection must be an array");
    for (const entry of projection) {
      if (entry?.kind !== "file" || !sourceFile.test(entry.path ?? "") ||
          !(entry.contentKind === "starter" || entry.reason?.code === "active-responsibility") ||
          typeof entry.content !== "string" || !isCommentOnly(entry.content)) continue;
      candidates.set(entry.path, entry.content);
    }
  }
  for (const operation of operations) {
    if (operation?.kind !== "create-file" || !sourceFile.test(operation.path ?? "") ||
        !starterReasons.has(operation.reason?.code) || typeof operation.contents !== "string" ||
        !isCommentOnly(operation.contents)) continue;
    candidates.set(operation.path, operation.contents);
  }
  return candidates;
}

/** Assert only exact Knip findings for live, comment-only files in known seed projections/plans. */
export function assertSeedProviderOutcome(analysis, {
  root,
  projections = [],
  participantProjections = projections,
  operations = [],
  additionalDiagnosticKeys = [],
  additionalParticipantFiles = [],
}) {
  assert.deepEqual(analysis.errors, []);
  assert.deepEqual(analysis.unknown, []);
  assert.ok(Array.isArray(analysis.execution?.records), "analysis must include execution records");
  assert.ok(Array.isArray(additionalParticipantFiles), "additional participant files must be an array");
  const generatedE2e = new Set(participantProjections.flat().filter((entry) => entry?.kind === "file" && /\.e2e\.test\.[cm]?[jt]sx?$/.test(entry.path))
    .map(({ path: file }) => file));
  for (const relativePath of additionalParticipantFiles) {
    assert.equal(typeof relativePath, "string", "additional participant file paths must be strings");
    assert.ok(/\.e2e\.test\.[cm]?[jt]sx?$/i.test(relativePath),
      `additional participant file must be an E2E test: ${relativePath}`);
    assert.ok(!relativePath.includes("\\"), `additional participant file must use a consumer-relative POSIX path: ${relativePath}`);
    const absolutePath = absoluteProjectionPath(root, relativePath);
    const fileStat = fs.lstatSync(absolutePath);
    assert.ok(fileStat.isFile() && fileStat.size > 0,
      `additional participant file must be a nonempty regular file: ${relativePath}`);
    const realRoot = fs.realpathSync(root);
    const realPath = fs.realpathSync(absolutePath);
    const relativeRealPath = path.relative(realRoot, realPath);
    assert.ok(relativeRealPath && relativeRealPath !== ".." && !relativeRealPath.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relativeRealPath), `additional participant file must stay inside its consumer: ${relativePath}`);
    generatedE2e.add(relativePath);
  }
  assert.deepEqual(analysis.execution.records.filter(({ status, ruleId, executor, scope }) => status === "failed" || status === "unknown" &&
    !(ruleId === "TEST-025" && executor.provider === "repoatlas" && executor.rule === "testing-system" && scope.coverage === "unknown" &&
      scope.paths.length > 0 && scope.paths.every((file) => generatedE2e.has(file)))), [],
  "only static participant inspection of projected or explicitly named browser scenarios may retain unknown execution coverage");

  const expectedWarnings = [...commentOnlyCandidates({ projections, operations })]
    .filter(([relativePath, projectedContents]) => {
      const contents = currentContents(root, relativePath);
      return typeof contents === "string" && isCommentOnly(projectedContents) && isCommentOnly(contents);
    })
    .map(([file]) => ["DEAD-001", "warning", file.replaceAll("\\", "/"), "files", "knip", "files"])
    .sort((left, right) => left[2].localeCompare(right[2]));
  const actualWarnings = analysis.diagnostics
    .filter(({ ruleId }) => ruleId === "DEAD-001")
    .map(({ ruleId, severity, location, evidence, provider }) =>
      [ruleId, severity, location?.file ?? null, evidence?.issueType ?? null, provider?.id ?? null, provider?.rule ?? null])
    .sort((left, right) => String(left[2]).localeCompare(String(right[2])));
  assert.deepEqual(actualWarnings, expectedWarnings,
    "only projected, currently comment-only seed placeholders may produce Knip file warnings");

  const warningKeys = expectedWarnings.map(([, , file]) => `${file}:DEAD-001`);
  const actualKeys = analysis.diagnostics.map(({ ruleId, location }) =>
    `${location?.file ?? "<repository>"}:${ruleId}`).sort();
  assert.deepEqual(actualKeys, [...warningKeys, ...additionalDiagnosticKeys].sort(),
    "analysis diagnostics must exactly match the known seed warnings and fixture expectations");
  return warningKeys;
}
