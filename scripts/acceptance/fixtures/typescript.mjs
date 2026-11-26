import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONSUMER_TYPESCRIPT_PACKAGE, CONSUMER_TYPESCRIPT_SPECIFIER } from "../../../packages/analyzer/src/domain/architecture/consumer-typescript.js";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const compilerPackage = path.join(repository, "node_modules", CONSUMER_TYPESCRIPT_PACKAGE);
export const nativeTypeScriptDevDependencies = { [CONSUMER_TYPESCRIPT_PACKAGE]: CONSUMER_TYPESCRIPT_SPECIFIER };

/** Link the repository's pinned native TypeScript into an isolated consumer fixture. */
export function linkConsumerTypeScript(root) {
  const packageDirectory = path.join(root, "node_modules/@typescript");
  const target = path.join(packageDirectory, "native");
  fs.mkdirSync(packageDirectory, { recursive: true });
  if (fs.existsSync(target)) return target;
  fs.symlinkSync(compilerPackage, target, process.platform === "win32" ? "junction" : "dir");
  return target;
}
