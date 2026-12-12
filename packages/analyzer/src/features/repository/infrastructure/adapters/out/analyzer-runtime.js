import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const analyzerPackageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../../..");
const analyzerManifestPath = path.join(analyzerPackageRoot, "package.json");

function sourceFiles(directory, output = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
    const filename = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) sourceFiles(filename, output);
    else if (entry.isFile()) output.push(filename);
  }
  return output;
}

/** Hash analyzer source and its package contract on every call. */
export function computeAnalyzerSourceFingerprint(sourceDirectory = path.join(analyzerPackageRoot, "src"), manifestPath = analyzerManifestPath) {
  const hash = createHash("sha256");
  const files = [...sourceFiles(sourceDirectory), manifestPath].sort((left, right) => left.localeCompare(right));
  for (const filename of files) {
    hash.update(path.relative(analyzerPackageRoot, filename).split(path.sep).join("/")).update("\0");
    hash.update(fs.readFileSync(filename)).update("\0");
  }
  return hash.digest("hex");
}

export function describeAnalyzerRuntime(errors) {
  let manifest = null;
  let sourceFingerprint = null;
  try { manifest = JSON.parse(fs.readFileSync(analyzerManifestPath, "utf8")); }
  catch (error) {
    errors.push({ code: "analyzer-manifest-unavailable", message: error.message });
  }
  try { sourceFingerprint = computeAnalyzerSourceFingerprint(); }
  catch (error) {
    errors.push({ code: "analyzer-source-unavailable", message: error.message });
  }
  return { manifest, analyzer: { version: typeof manifest?.version === "string" ? manifest.version : null, sourceFingerprint } };
}
