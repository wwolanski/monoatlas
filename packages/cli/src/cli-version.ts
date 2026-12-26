import { readFileSync } from "node:fs";

export function cliVersion(): string {
  const manifest: unknown = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  if (typeof manifest !== "object" || manifest === null || !("version" in manifest) || typeof manifest.version !== "string") {
    throw new TypeError("The MonoAtlas CLI package manifest does not contain a version string.");
  }
  return manifest.version;
}
