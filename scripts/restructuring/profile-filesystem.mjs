import fs from "node:fs";

const outputDirectory = process.env.REPOATLAS_PROFILE_DIR;
if (!outputDirectory) throw new Error("REPOATLAS_PROFILE_DIR is required for RepoAtlas profiling.");

const counters = {};
const originals = new Map();
const add = (operation, started, result, error, extra = {}) => {
  const current = counters[operation] ??= { calls: 0, elapsedMs: 0, bytes: 0, entries: 0, failures: 0 };
  current.calls += 1;
  current.elapsedMs += Number(process.hrtime.bigint() - started) / 1_000_000;
  if (error) current.failures += 1;
  if (Buffer.isBuffer(result) || typeof result === "string") current.bytes += Buffer.byteLength(result);
  if (Array.isArray(result)) current.entries += result.length;
  current.bytes += extra.bytes ?? 0;
  current.entries += extra.entries ?? 0;
};

function wrapSync(target, operation) {
  const original = target[operation];
  if (typeof original !== "function") return;
  originals.set(`${operation}:sync`, original);
  target[operation] = function instrumentedSync(...args) {
    const started = process.hrtime.bigint();
    try {
      const result = original.apply(this, args);
      add(`${operation}:sync`, started, result);
      return result;
    } catch (error) {
      add(`${operation}:sync`, started, undefined, error);
      throw error;
    }
  };
}

function wrapPromise(operation) {
  const original = fs.promises[operation];
  if (typeof original !== "function") return;
  originals.set(`${operation}:promise`, original);
  fs.promises[operation] = async function instrumentedPromise(...args) {
    const started = process.hrtime.bigint();
    try {
      const result = await original.apply(this, args);
      add(`${operation}:promise`, started, result);
      return result;
    } catch (error) {
      add(`${operation}:promise`, started, undefined, error);
      throw error;
    }
  };
}

for (const operation of ["accessSync", "existsSync", "lstatSync", "readFileSync", "readdirSync", "realpathSync", "statSync"]) {
  wrapSync(fs, operation);
}
for (const operation of ["access", "lstat", "readFile", "readdir", "realpath", "stat"]) {
  const original = fs[operation];
  if (typeof original !== "function") continue;
  originals.set(`${operation}:callback`, original);
  fs[operation] = function instrumentedCallback(...args) {
    const callback = args.at(-1);
    if (typeof callback !== "function") return original.apply(this, args);
    const started = process.hrtime.bigint();
    args[args.length - 1] = function measuredCallback(error, result, ...rest) {
      add(`${operation}:callback`, started, result, error);
      return callback.call(this, error, result, ...rest);
    };
    return original.apply(this, args);
  };
}
for (const operation of ["access", "lstat", "readFile", "readdir", "realpath", "stat"]) wrapPromise(operation);

process.on("exit", () => {
  const output = {
    pid: process.pid,
    parentPid: process.ppid,
    node: process.version,
    counters: Object.fromEntries(Object.entries(counters).map(([operation, values]) =>
      [operation, { ...values, elapsedMs: Math.round(values.elapsedMs * 100) / 100 }])),
  };
  const writeFileSync = originals.get("writeFileSync:sync") ?? fs.writeFileSync;
  writeFileSync.call(fs, `${outputDirectory}/${process.pid}.filesystem.json`, `${JSON.stringify(output, null, 2)}\n`);
});
