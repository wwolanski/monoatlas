import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { lstat, mkdir, readFile, readlink, readdir, realpath, writeFile } from "node:fs/promises";
import path from "node:path";

interface StoredEvidence {
  apiVersion: string;
  runId: string;
  scope?: { suiteId?: string; variantId?: string };
}

interface FileTestEvidenceStore {
  fingerprintSecretValue: (value: string, root: string) => Promise<string>;
  save(root: string, evidence: StoredEvidence, options?: { origin?: string; verified?: boolean }): Promise<string>;
  read(root: string, filters?: { suiteId?: string; variantId?: string }): Promise<(StoredEvidence & {
    trust: { status: string; source: string };
  })[]>;
}

const EVIDENCE_API = "monoatlas.test-run/v1";
const safeName = (value: string) => /^[a-zA-Z0-9._-]+$/.test(value) && !value.includes("..") ? value : null;
const canonical = (evidence: object) => JSON.stringify(Object.fromEntries(Object.entries(evidence).filter(([key]) => !["trust", "provenance"].includes(key))));

async function resolvedPathWithMissingTail(value: string) {
  const visitedLinks = new Set();
  async function resolve(candidate: string): Promise<string> {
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
        if ((error as NodeJS.ErrnoException)?.code !== "ENOENT" && (error as NodeJS.ErrnoException)?.code !== "ENOTDIR") throw error;
        const parent = path.dirname(current);
        if (parent === current) throw error;
        tail.push(path.basename(current));
        current = parent;
      }
    }
  }
  return resolve(path.resolve(value));
}

function assertExternalDirectory(output: string, repository: string) {
  const relative = path.relative(repository, output);
  if (!relative || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))) {
    throw new TypeError("Evidence key and reports must be stored outside the analyzed repository.");
  }
}

async function localKey(directory: string) {
  const keyPath = path.join(directory, ".monoatlas-testing-key");
  try { return await readFile(keyPath); } catch (error) { if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error; }
  const key = randomBytes(32);
  try { await writeFile(keyPath, key, { flag: "wx", mode: 0o600 }); return key; }
  catch (error) { if ((error as NodeJS.ErrnoException)?.code !== "EEXIST") throw error; return readFile(keyPath); }
}

function validSignature(key: Buffer, evidence: object, signature: unknown) {
  if (typeof signature !== "string" || !/^[a-f0-9]{64}$/.test(signature)) return false;
  const actual = createHmac("sha256", key).update(canonical(evidence)).digest();
  const expected = Buffer.from(signature, "hex");
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}

/** File-backed receipts live at a caller-selected path; importing one never runs its contents. */
export function createFileTestEvidenceStore({ directory }: { directory: string }): FileTestEvidenceStore {
  if (!directory || !path.isAbsolute(directory)) throw new TypeError("Evidence directory must be an explicit absolute path outside the repository.");
  async function resolvedExternalDirectory(root: string) {
    const [prospective, repository] = await Promise.all([resolvedPathWithMissingTail(directory), realpath(root)]);
    assertExternalDirectory(prospective, repository);
    await mkdir(directory, { recursive: true });
    const [output, resolvedRepository] = await Promise.all([realpath(directory), realpath(root)]);
    assertExternalDirectory(output, resolvedRepository);
    return output;
  }
  return {
    async fingerprintSecretValue(value: string, root: string) {
      if (typeof value !== "string") throw new TypeError("Secret environment fingerprints require the observed string value.");
      const output = await resolvedExternalDirectory(root);
      const key = await localKey(output);
      return `hmac-sha256:${createHmac("sha256", key).update("monoatlas-secret-environment/v1\0").update(value).digest("hex")}`;
    },
    async save(root: string, evidence: StoredEvidence, { origin = "local-execution", verified = false } = {}) {
      if (evidence?.apiVersion !== EVIDENCE_API || !safeName(evidence.runId)) throw new TypeError("Refusing to persist an invalid test-run evidence record.");
      const output = await resolvedExternalDirectory(root);
      const target = path.join(output, `${evidence.runId}.json`);
      const shouldSign = origin === "local-execution" || origin === "verified-import" && verified === true;
      const savedOrigin = shouldSign ? origin : "import";
      const signature = shouldSign ? createHmac("sha256", await localKey(output)).update(canonical(evidence)).digest("hex") : null;
      const envelope = { apiVersion: "monoatlas.test-store/v1", origin: savedOrigin, evidence,
        ...(signature ? { signature } : {}) };
      await writeFile(target, `${JSON.stringify(envelope, null, 2)}\n`, { flag: "wx" });
      return target;
    },
    async read(root: string, filters: { suiteId?: string; variantId?: string } = {}) {
      const outputDirectory = await resolvedExternalDirectory(root);
      const key = await localKey(outputDirectory);
      const entries = await readdir(outputDirectory, { withFileTypes: true });
      const output = [];
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
        let value: { apiVersion: string; evidence: StoredEvidence; origin: string; signature?: string };
        try { value = JSON.parse(await readFile(path.join(outputDirectory, entry.name), "utf8")) as typeof value; } catch { continue; }
        if (value.apiVersion !== "monoatlas.test-store/v1" || value.evidence?.apiVersion !== EVIDENCE_API) continue;
        const evidence = value.evidence;
        if (filters.suiteId && evidence.scope?.suiteId !== filters.suiteId) continue;
        if (filters.variantId && evidence.scope?.variantId !== filters.variantId) continue;
        const authentic = validSignature(key, evidence, value.signature);
        const trustedLocal = authentic && value.origin === "local-execution";
        const trustedCi = authentic && value.origin === "verified-import";
        output.push({ ...evidence, trust: trustedCi ? { status: "verified-ci", source: "verified-import" }
          : trustedLocal ? { status: "local", source: "monoatlas-local-record" } : { status: "untrusted", source: "local-file-import" } });
      }
      return output.sort((left, right) => left.runId.localeCompare(right.runId));
    },
  };
}
