import { createHash } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const compareText = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
const sha256 = (value: Buffer) => createHash("sha256").update(value).digest("hex");

/** Resolve the converter from the adapter installation, independently of the consumer workspace. */
export async function nodeCoverageInput(): Promise<{ path: string; sha256: string }> {
  const manifest = createRequire(import.meta.url).resolve("v8-to-istanbul/package.json");
  return { path: "runner-package:v8-to-istanbul", sha256: sha256(await readFile(manifest)) };
}

/** One runtime identity for both runner observations and persisted evidence freshness. */
export async function testingRuntimeInputs(): Promise<{ path: string; sha256: string; }[]> {
  const moduleDirectory = typeof import.meta.dirname === "string"
    ? import.meta.dirname : path.dirname(fileURLToPath(import.meta.url));
  const runtimeRoot = path.resolve(moduleDirectory, "../../../../");
  const inputs: { path: string; sha256: string }[] = [];
  const visit = async (directory: string, relative = "") => {
    const entries = (await readdir(directory, { withFileTypes: true })).sort((left, right) => compareText(left.name, right.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) throw Object.assign(new TypeError("Analyzer runtime symlinks are outside the supported runtime identity profile."),
        { code: "TEST_RUNTIME_SYMLINK_UNSUPPORTED" });
      const child = path.join(directory, entry.name);
      const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await visit(child, childRelative);
      else if (entry.isFile()) inputs.push({ path: `adapter:${path.basename(runtimeRoot)}/${childRelative}`, sha256: sha256(await readFile(child)) });
    }
  };
  await visit(runtimeRoot);
  const manifest = path.resolve(runtimeRoot, "../package.json");
  const manifestStat = await lstat(manifest);
  if (!manifestStat.isFile()) throw Object.assign(new TypeError("Analyzer runtime manifest must be a regular file."), { code: "TEST_RUNTIME_MANIFEST_UNSUPPORTED" });
  inputs.push({ path: "adapter:package.json", sha256: sha256(await readFile(manifest)) });
  return inputs.sort((left, right) => compareText(left.path, right.path));
}
