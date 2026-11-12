import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { lstat, mkdir, readFile, readlink, readdir, realpath, writeFile } from "node:fs/promises";
import path from "node:path";

const EVIDENCE_API = "repoatlas.test-run/v1";
const safeName = (value) => /^[a-zA-Z0-9._-]+$/.test(value) && !value.includes("..") ? value : null;
const canonical = (evidence) => JSON.stringify(Object.fromEntries(Object.entries(evidence).filter(([key]) => !["trust", "provenance"].includes(key))));

async function resolvedPathWithMissingTail(value) {
  const visitedLinks = new Set();
  async function resolve(candidate) {
    const tail = [];
    let current = path.resolve(candidate);
    while (true) {
      try {
        const entry = await lstat(current);
        if (entry.isSymbolicLink()) {
          if (visitedLinks.has(current)) throw Object.assign(new Error(`Symbolic link cycle at ${current}.`), { code: "ELOOP" });
          visitedLinks.add(current);
          const target = await readlink(current);
          return resolve(path.resolve(path.dirname(current), target, ...tail.reverse()));
        }
        return path.resolve(await realpath(current), ...tail.reverse());
      } catch (error) {
        if (error?.code !== "ENOENT" && error?.code !== "ENOTDIR") throw error;
        const parent = path.dirname(current);
        if (parent === current) throw error;
        tail.push(path.basename(current));
        current = parent;
      }
    }
  }
  return resolve(path.resolve(value));
}

function assertExternalDirectory(output, repository) {
  const relative = path.relative(repository, output);
  if (!relative || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))) {
    throw new TypeError("Evidence key and reports must be stored outside the analyzed repository.");
  }
}

async function localKey(directory) {
  const keyPath = path.join(directory, ".repoatlas-testing-key");
  try { return await readFile(keyPath); } catch (error) { if (error?.code !== "ENOENT") throw error; }
  const key = randomBytes(32);
  try { await writeFile(keyPath, key, { flag: "wx", mode: 0o600 }); return key; }
  catch (error) { if (error?.code !== "EEXIST") throw error; return readFile(keyPath); }
}

function validSignature(key, evidence, signature) {
  if (typeof signature !== "string" || !/^[a-f0-9]{64}$/.test(signature)) return false;
  const actual = createHmac("sha256", key).update(canonical(evidence)).digest();
  const expected = Buffer.from(signature, "hex");
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}

/** File-backed receipts live at a caller-selected path; importing one never runs its contents. */
export function createFileTestEvidenceStore({ directory }) {
  if (!directory || !path.isAbsolute(directory)) throw new TypeError("Evidence directory must be an explicit absolute path outside the repository.");
  async function resolvedExternalDirectory(root) {
    const [prospective, repository] = await Promise.all([resolvedPathWithMissingTail(directory), realpath(root)]);
    assertExternalDirectory(prospective, repository);
    await mkdir(directory, { recursive: true });
    const [output, resolvedRepository] = await Promise.all([realpath(directory), realpath(root)]);
    assertExternalDirectory(output, resolvedRepository);
    return output;
  }
  return {
    async fingerprintSecretValue(value, root) {
      if (typeof value !== "string") throw new TypeError("Secret environment fingerprints require the observed string value.");
      const output = await resolvedExternalDirectory(root);
      const key = await localKey(output);
      return `hmac-sha256:${createHmac("sha256", key).update("repoatlas-secret-environment/v1\0").update(value).digest("hex")}`;
    },
    async save(root, evidence, { origin = "local-execution", verified = false } = {}) {
      if (evidence?.apiVersion !== EVIDENCE_API || !safeName(evidence.runId)) throw new TypeError("Refusing to persist an invalid test-run evidence record.");
      const output = await resolvedExternalDirectory(root);
      const target = path.join(output, `${evidence.runId}.json`);
      const shouldSign = origin === "local-execution" || origin === "verified-import" && verified === true;
      const savedOrigin = shouldSign ? origin : "import";
      const signature = shouldSign ? createHmac("sha256", await localKey(output)).update(canonical(evidence)).digest("hex") : null;
      const envelope = { apiVersion: "repoatlas.test-store/v1", origin: savedOrigin, evidence,
        ...(signature ? { signature } : {}) };
      await writeFile(target, `${JSON.stringify(envelope, null, 2)}\n`, { flag: "wx" });
      return target;
    },
    async read(root, filters = {}) {
      const outputDirectory = await resolvedExternalDirectory(root);
      const key = await localKey(outputDirectory);
      const entries = await readdir(outputDirectory, { withFileTypes: true });
      const output = [];
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
        let value;
        try { value = JSON.parse(await readFile(path.join(outputDirectory, entry.name), "utf8")); } catch { continue; }
        if (value.apiVersion !== "repoatlas.test-store/v1" || value.evidence?.apiVersion !== EVIDENCE_API) continue;
        const evidence = value.evidence;
        if (filters.suiteId && evidence.scope?.suiteId !== filters.suiteId) continue;
        if (filters.variantId && evidence.scope?.variantId !== filters.variantId) continue;
        const authentic = validSignature(key, evidence, value.signature);
        const trustedLocal = authentic && value.origin === "local-execution";
        const trustedCi = authentic && value.origin === "verified-import";
        output.push({ ...evidence, trust: trustedCi ? { status: "verified-ci", source: "verified-import" }
          : trustedLocal ? { status: "local", source: "repoatlas-local-record" } : { status: "untrusted", source: "local-file-import" } });
      }
      return output.sort((left, right) => left.runId.localeCompare(right.runId));
    },
  };
}
