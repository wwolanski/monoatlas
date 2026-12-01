import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import repositoryManifest from "../../../package.json" with { type: "json" };

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const compilerPackageName = "@typescript/native";
const compilerPackage = path.join(repository, "node_modules", compilerPackageName);
export const nativeTypeScriptDevDependencies = { [compilerPackageName]: repositoryManifest.devDependencies[compilerPackageName] };

/** Link the repository's pinned native TypeScript into an isolated consumer fixture. */
export function linkConsumerTypeScript(root) {
  const packageDirectory = path.join(root, "node_modules/@typescript");
  const target = path.join(packageDirectory, "native");
  fs.mkdirSync(packageDirectory, { recursive: true });
  if (fs.existsSync(target)) return target;
  fs.symlinkSync(compilerPackage, target, process.platform === "win32" ? "junction" : "dir");
  return target;
}
