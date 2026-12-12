import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import ts from "typescript";

import { CONSUMER_TYPESCRIPT_PACKAGE, CONSUMER_TYPESCRIPT_SPECIFIER, CONSUMER_TYPESCRIPT_VERSION } from "#src/features/architecture/domain/consumer-typescript.js";

const install = `Install the exact native compiler in the consumer's dependency root, for example: npm install --save-dev --save-exact ${CONSUMER_TYPESCRIPT_PACKAGE}@${CONSUMER_TYPESCRIPT_SPECIFIER}. Include optional dependencies for this platform.`;

function dependencyError(from, version, reason) {
  const error = new Error(`TypeScript ${CONSUMER_TYPESCRIPT_VERSION} is required from "${from}"; found ${version ?? "no TypeScript installation"}. ${reason} ${install}`);
  error.code = "typescript-dependency";
  error.field = from;
  error.requiredVersion = CONSUMER_TYPESCRIPT_VERSION;
  error.actualVersion = version;
  return error;
}

// Search consumer node_modules and its ancestors, excluding global and NODE_PATH lookups.
function consumerManifest(directory) {
  for (let current = directory; ; current = path.dirname(current)) {
    for (const name of [CONSUMER_TYPESCRIPT_PACKAGE, "typescript"]) {
      const filename = path.join(current, "node_modules", name, "package.json");
      try { return fs.realpathSync(filename); }
      catch (error) { if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error; }
    }
    if (path.dirname(current) === current) return null;
  }
}

export function resolveConsumerTypeScript(root, fromDirectory = root, cache = new Map()) {
  const from = path.resolve(fromDirectory);
  let version = null;
  try {
    const manifest = consumerManifest(from);
    if (!manifest) throw dependencyError(from, null, "The consumer package could not be resolved.");
    if (cache.has(manifest)) return cache.get(manifest);
    const pkg = JSON.parse(fs.readFileSync(manifest, "utf8"));
    version = pkg.version ?? null;
    if (pkg.name !== "typescript" || version !== CONSUMER_TYPESCRIPT_VERSION) {
      throw dependencyError(from, version, `Resolved ${manifest}.`);
    }
    const launcher = pkg.bin?.tsc;
    if (typeof launcher !== "string") throw new Error("The package does not declare bin.tsc.");
    const wrapper = path.resolve(path.dirname(manifest), launcher);
    fs.accessSync(wrapper, fs.constants.R_OK);
    if (!fs.statSync(wrapper).isFile()) throw new Error(`The tsc launcher at ${wrapper} must be a file.`);
    const platformName = `@typescript/typescript-${process.platform}-${process.arch}`;
    if (pkg.optionalDependencies?.[platformName] !== version) throw new Error(`The compiler does not declare ${platformName}@${version}.`);
    const platformManifest = createRequire(manifest).resolve(`${platformName}/package.json`);
    const platform = JSON.parse(fs.readFileSync(platformManifest, "utf8"));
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
    if (error.code === "typescript-dependency") throw error;
    throw dependencyError(from, version, `Could not use the installed compiler. ${error.message}`);
  }
}

export function declaredTypeScriptProjects(tooling) {
  return [...new Set([tooling?.typescript?.projects, tooling?.tools?.typecheck?.projects].flatMap((value) => Array.isArray(value) ? value : []))];
}

export function validateConsumerTypeScript({ root, config, command }) {
  if (!["check", "typecheck"].includes(command)) return;
  const tooling = config.tooling ?? config;
  const configured = declaredTypeScriptProjects(tooling);
  const cache = new Map();
  const validated = new Set();
  const validateFrom = (directory) => {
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
  const visited = new Set();
  // Parse config and inherited references only. The project discovery stage owns source enumeration and config diagnostics.
  const host = { ...ts.sys, readDirectory: () => [] };
  const visit = (relative) => {
    const filename = path.resolve(root, relative);
    const within = path.relative(root, filename);
    if (within === ".." || within.startsWith(`..${path.sep}`) || path.isAbsolute(within) || visited.has(filename)) return;
    visited.add(filename);
    validateFrom(path.dirname(filename));
    const configFile = ts.readConfigFile(filename, host.readFile);
    if (configFile.error) return;
    const parsed = ts.parseJsonConfigFileContent(configFile.config, host, path.dirname(filename), undefined, filename);
    for (const reference of parsed.projectReferences ?? []) visit(ts.resolveProjectReferencePath(reference));
  };
  for (const filename of configured) visit(filename);
}
