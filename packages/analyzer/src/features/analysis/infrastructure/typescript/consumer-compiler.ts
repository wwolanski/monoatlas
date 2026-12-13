import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import ts from "typescript";

import { isJsonObject, parseJsonObject } from "#src/features/analysis/infrastructure/json/json-object.js";
import { CONSUMER_TYPESCRIPT_PACKAGE, CONSUMER_TYPESCRIPT_SPECIFIER, CONSUMER_TYPESCRIPT_VERSION } from "#src/features/architecture/primitives.js";

export interface CompilerTooling {
  typescript?: { projects?: readonly string[]; lintProject?: string | null };
  tools?: { typecheck?: { projects?: readonly string[]; enabled?: boolean }; output?: object };
}
export type CompilerConfig = CompilerTooling & { tooling?: CompilerTooling };

export interface ConsumerCompiler {
  version: string;
  manifest: string;
  wrapper: string;
  platformManifest: string;
  binary: string;
}

const install = `Install the exact native compiler in the consumer's dependency root, for example: npm install --save-dev --save-exact ${CONSUMER_TYPESCRIPT_PACKAGE}@${CONSUMER_TYPESCRIPT_SPECIFIER}. Include optional dependencies for this platform.`;

function dependencyError(from: string, version: string | null, reason: string) {
  return Object.assign(new Error(`TypeScript ${CONSUMER_TYPESCRIPT_VERSION} is required from "${from}"; found ${version ?? "no TypeScript installation"}. ${reason} ${install}`), {
    code: "typescript-dependency", field: from, requiredVersion: CONSUMER_TYPESCRIPT_VERSION, actualVersion: version,
  });
}

// Search consumer node_modules and its ancestors, excluding global and NODE_PATH lookups.
function consumerManifest(directory: string) {
  for (let current = directory; ; current = path.dirname(current)) {
    for (const name of [CONSUMER_TYPESCRIPT_PACKAGE, "typescript"]) {
      const filename = path.join(current, "node_modules", name, "package.json");
      try { return fs.realpathSync(filename); }
      catch (error) { if (!(error instanceof Error && "code" in error) || error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error; }
    }
    if (path.dirname(current) === current) return null;
  }
}

export function resolveConsumerTypeScript(root: string, fromDirectory = root, cache = new Map<string, ConsumerCompiler>()): ConsumerCompiler {
  const from = path.resolve(fromDirectory);
  let version: string | null = null;
  try {
    const manifest = consumerManifest(from);
    if (!manifest) throw dependencyError(from, null, "The consumer package could not be resolved.");
    const cached = cache.get(manifest);
    if (cached) return cached;
    const pkg = parseJsonObject(fs.readFileSync(manifest, "utf8"));
    version = typeof pkg.version === "string" ? pkg.version : null;
    if (pkg.name !== "typescript" || version !== CONSUMER_TYPESCRIPT_VERSION) {
      throw dependencyError(from, version, `Resolved ${manifest}.`);
    }
    const launcher = isJsonObject(pkg.bin) ? pkg.bin.tsc : undefined;
    if (typeof launcher !== "string") throw new Error("The package does not declare bin.tsc.");
    const wrapper = path.resolve(path.dirname(manifest), launcher);
    fs.accessSync(wrapper, fs.constants.R_OK);
    if (!fs.statSync(wrapper).isFile()) throw new Error(`The tsc launcher at ${wrapper} must be a file.`);
    const platformName = `@typescript/typescript-${process.platform}-${process.arch}`;
    if (!isJsonObject(pkg.optionalDependencies) || pkg.optionalDependencies[platformName] !== version) throw new Error(`The compiler does not declare ${platformName}@${version}.`);
    const platformManifest = createRequire(manifest).resolve(`${platformName}/package.json`);
    const platform = parseJsonObject(fs.readFileSync(platformManifest, "utf8"));
    if (typeof platform.name !== "string" || typeof platform.version !== "string") {
      throw new Error(`Missing platform package identity at ${platformManifest}.`);
    }
    if (platform.name !== platformName || platform.version !== version) {
      throw new Error(`Expected ${platformName}@${version} at ${platformManifest}; found ${platform.name}@${platform.version}.`);
    }
    const binary = path.join(path.dirname(platformManifest), "lib", process.platform === "win32" ? "tsc.exe" : "tsc");
    fs.accessSync(binary, fs.constants.X_OK);
    if (!fs.statSync(binary).isFile()) throw new Error(`The native tsc at ${binary} must be a file.`);
    const compiler = { version, manifest, wrapper, platformManifest, binary };
    cache.set(manifest, compiler);
    return compiler;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "typescript-dependency") throw error;
    throw dependencyError(from, version, `Could not use the installed compiler. ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function declaredTypeScriptProjects(tooling: CompilerTooling): string[] {
  const configured = [tooling?.typescript?.projects, tooling?.tools?.typecheck?.projects];
  const projects = configured.flatMap((list) =>
    Array.isArray(list) ? list.filter((item: unknown): item is string => typeof item === "string") : []);
  return [...new Set(projects)];
}

export function validateConsumerTypeScript({ root, config, command }: { root: string; config: CompilerConfig; command: string }): void {
  if (!["check", "typecheck"].includes(command)) return;
  const tooling = config.tooling ?? config;
  const configured = declaredTypeScriptProjects(tooling);
  const cache = new Map<string, ConsumerCompiler>();
  const validated = new Set<string>();
  const validateFrom = (directory: string) => {
    const compiler = resolveConsumerTypeScript(root, directory, cache);
    if (validated.has(compiler.binary)) return;
    const result = spawnSync(compiler.binary, ["--version"], { cwd: root, encoding: "utf8", timeout: 5_000,
      maxBuffer: 32 * 1024, windowsHide: true });
    if (result.status !== 0 || result.stdout?.trim() !== `Version ${CONSUMER_TYPESCRIPT_VERSION}`) {
      const detail = result.error?.message ?? result.stderr?.trim() ?? "";
      throw dependencyError(directory, compiler.version, `Could not verify the native tsc at ${compiler.binary}. ${detail}`);
    }
    validated.add(compiler.binary);
  };
  if (!configured.length) validateFrom(root);
  const visited = new Set<string>();
  // Parse config and inherited references only. The project discovery stage owns source enumeration and config diagnostics.
  const host = { ...ts.sys, readDirectory: () => [] };
  const visit = (relative: string) => {
    const filename = path.resolve(root, relative);
    const within = path.relative(root, filename);
    if (within === ".." || within.startsWith(`..${path.sep}`) || path.isAbsolute(within) || visited.has(filename)) return;
    visited.add(filename);
    validateFrom(path.dirname(filename));
    const configFile = ts.readConfigFile(filename, host.readFile.bind(host));
    if (configFile.error) return;
    const parsed = ts.parseJsonConfigFileContent(configFile.config, host, path.dirname(filename), undefined, filename);
    for (const reference of parsed.projectReferences ?? []) visit(ts.resolveProjectReferencePath(reference));
  };
  for (const filename of configured) visit(filename);
}
