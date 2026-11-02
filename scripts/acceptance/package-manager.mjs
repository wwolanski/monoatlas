import fs from "node:fs";
import path from "node:path";

const packageManagerCli = {
  npm: (root) => path.join(root, "npm", "bin", "npm-cli.js"),
  corepack: (root) => path.join(root, "corepack", "dist", "corepack.js"),
};

function existingFile(filename) {
  try {
    return fs.statSync(filename).isFile();
  } catch {
    return false;
  }
}

/** Resolve an installed package-manager JavaScript CLI for Node-based spawning. */
export function resolvePackageManager(name, {
  nodePath = process.execPath,
  platform = process.platform,
  env = process.env,
} = {}) {
  const cliPath = packageManagerCli[name];
  if (!cliPath) throw new TypeError(`Unsupported package manager: ${name}`);

  const candidates = [];
  const launchedByNpm = /^npm\//i.test(env.npm_config_user_agent ?? "") &&
      typeof env.npm_execpath === "string" &&
      path.basename(env.npm_execpath).toLowerCase() === "npm-cli.js" &&
      existingFile(env.npm_execpath);
  if (name === "npm" && launchedByNpm) {
    candidates.push(env.npm_execpath);
  }
  if (typeof env.npm_config_prefix === "string" && env.npm_config_prefix.trim()) {
    const prefix = path.resolve(env.npm_config_prefix);
    const globalModules = platform === "win32"
      ? [path.join(prefix, "node_modules")]
      : [path.join(prefix, "lib", "node_modules"), path.join(prefix, "node_modules")];
    candidates.push(...globalModules.map((root) => cliPath(root)));
  }
  if (platform === "win32" && typeof env.APPDATA === "string" && env.APPDATA.trim()) {
    candidates.push(cliPath(path.join(env.APPDATA, "npm", "node_modules")));
  }
  if (name === "corepack" && launchedByNpm) {
    const npmNodeModules = path.dirname(path.dirname(path.dirname(env.npm_execpath)));
    candidates.push(cliPath(npmNodeModules));
  }

  const nodeDirectory = path.dirname(nodePath);
  candidates.push(
    cliPath(path.join(nodeDirectory, "node_modules")),
    cliPath(path.resolve(nodeDirectory, "..", "lib", "node_modules")),
  );
  const resolved = candidates.find(existingFile);
  if (!resolved) {
    throw new Error(`Could not resolve ${name} JavaScript CLI for ${platform} from npm_execpath or global Node package-manager locations.`);
  }
  return { executable: nodePath, args: [resolved] };
}
