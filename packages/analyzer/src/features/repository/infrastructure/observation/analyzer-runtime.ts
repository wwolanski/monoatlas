import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Manifest } from "#src/features/repository/infrastructure/observation/package-inventory.types.js";

const runtimeRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const analyzerPackageRoot = path.dirname(runtimeRoot);
const analyzerManifestPath = path.join(analyzerPackageRoot, "package.json");

function sourceFiles(directory: string, output: string[] = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new TypeError(`Unexpected analyzer runtime symlink: ${filename}`);
    if (entry.isDirectory()) sourceFiles(filename, output);
    else if (entry.isFile()) output.push(filename);
  }
  return output;
}

/** Hash the executing tree and package contract independently of the installation path. */
export function computeAnalyzerSourceFingerprint(sourceDirectory = runtimeRoot, manifestPath = analyzerManifestPath): string {
  const hash = createHash("sha256");
  const files = sourceFiles(sourceDirectory).map((filename) => path.relative(sourceDirectory, filename).split(path.sep).join("/")).sort();
  if (path.basename(sourceDirectory) === "dist") {
    const required: unknown = JSON.parse(fs.readFileSync(path.join(sourceDirectory, "runtime-files.json"), "utf8"));
    const present = new Set(files);
    if (!Array.isArray(required) || !required.length || !required.every((file): file is string => typeof file === "string")) throw new TypeError("Invalid analyzer runtime inventory.");
    for (const filename of required) {
      if (!present.has(filename)) throw new TypeError(`Missing analyzer runtime input: ${filename}`);
    }
  }
  hash.update("package.json").update("\0").update(fs.readFileSync(manifestPath)).update("\0");
  for (const filename of files) {
    hash.update(filename).update("\0").update(fs.readFileSync(path.join(sourceDirectory, filename))).update("\0");
  }
  return hash.digest("hex");
}

export function describeAnalyzerRuntimeWith(useComputeAnalyzerSourceFingerprint: typeof computeAnalyzerSourceFingerprint, errors: { code: string; message: string }[]): { manifest: Manifest | null; analyzer: { version: string | null; sourceFingerprint: string | null; }; } {
  let manifest: Manifest | null = null;
  let sourceFingerprint = null;
  try { manifest = JSON.parse(fs.readFileSync(analyzerManifestPath, "utf8")) as Manifest; }
  catch (error) {
    errors.push({ code: "analyzer-manifest-unavailable", message: error instanceof Error ? error.message : String(error) });
  }
  try { sourceFingerprint = useComputeAnalyzerSourceFingerprint(); }
  catch (error) {
    errors.push({ code: "analyzer-source-unavailable", message: error instanceof Error ? error.message : String(error) });
  }
  return { manifest, analyzer: { version: typeof manifest?.version === "string" ? manifest.version : null, sourceFingerprint } };
}
