import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const generatedPort = 4173;
const portsByConfig = new Map();

async function ephemeralLoopbackPort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object", "the OS should assign an ephemeral loopback port");
  const { port } = address;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

function replaceKnownOccurrence(contents, expected, replacement, label) {
  const occurrences = contents.split(expected).length - 1;
  assert.equal(occurrences, 1, `Generated Playwright config must contain exactly one ${label}.`);
  return contents.replace(expected, replacement);
}

function patchGeneratedConfig(contents, port) {
  const entries = [
    [`baseURL: "http://127.0.0.1:${generatedPort}"`, `baseURL: "http://127.0.0.1:${port}"`, "generated baseURL"],
    [`command: "npm run dev -- --host 127.0.0.1 --port ${generatedPort} --strictPort"`,
      `command: "npm run dev -- --host 127.0.0.1 --port ${port} --strictPort"`, "generated dev server command"],
    [`url: "http://127.0.0.1:${generatedPort}"`, `url: "http://127.0.0.1:${port}"`, "generated server URL"],
  ];
  if (port === generatedPort) return entries.reduce((result, [expected, replacement, label]) =>
    replaceKnownOccurrence(result, expected, replacement, label), contents);

  const defaults = entries.map(([expected]) => contents.split(expected).length - 1);
  if (defaults.every((count) => count === 1)) {
    return entries.reduce((result, [expected, replacement, label]) =>
      replaceKnownOccurrence(result, expected, replacement, label), contents);
  }

  const assignedEntries = entries.map(([, replacement, label]) => [replacement, label]);
  const assigned = assignedEntries.map(([expected]) => contents.split(expected).length - 1);
  assert.ok(assigned.every((count) => count === 1) && defaults.every((count) => count === 0),
    "Refusing to rewrite an unrecognized Playwright config; expected the generated MonoAtlas React/Vite format.");
  return contents;
}

/** Give one generated application's root config a stable port for all of its browser runs. */
export async function assignIsolatedPlaywrightPort(applicationRoot) {
  const root = path.resolve(applicationRoot);
  const configPath = path.join(root, "playwright.config.js");
  assert.equal(path.relative(root, configPath), "playwright.config.js",
    "Playwright config must be at the generated application's root.");
  const stat = fs.lstatSync(configPath);
  assert.ok(stat.isFile() && !stat.isSymbolicLink(), "Playwright config must be an isolated generated application file.");

  const port = portsByConfig.get(configPath) ?? await ephemeralLoopbackPort();
  const current = fs.readFileSync(configPath, "utf8");
  const updated = patchGeneratedConfig(current, port);
  if (updated !== current) fs.writeFileSync(configPath, updated);
  portsByConfig.set(configPath, port);
  return port;
}
