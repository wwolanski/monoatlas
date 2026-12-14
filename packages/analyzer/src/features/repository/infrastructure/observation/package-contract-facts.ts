import path from "node:path";

import type { PackageCapability } from "#src/features/architecture/index.js";
import { collectPublicDeclarationFacts } from "#src/features/repository/infrastructure/observation/package-declaration-facts.js";
import type { WorkspaceNode, WorkspaceInventory } from "#src/features/repository/infrastructure/observation/workspace-inventory.types.js";

type ContractInventory = Pick<WorkspaceInventory, "nodes" | "files" | "assetFiles">;

interface Resolution {
  target?: string | null;
  installedManifest?: string | null;
  status: string;
  reason?: string | null;
}

interface Resolver {
  resolve(request: { path: string; specifier: string; kind: "value" | "type"; host: "browser" | "node" }): Resolution;
}

interface ExportTarget { target: string; conditions: string[] }
interface ExportEntry { key: string; closed: boolean; targets: ExportTarget[] }
interface ExportProblem { conditions: string[]; reason: string }
interface UnresolvedContract {
  rule: string; stage: string; workspaceId: string; field: string | null; reason: string;
  owner?: WorkspaceNode["owner"]; exportKey?: string; conditions?: string[]; entry?: string; host?: PackageCapability;
}
interface Prerequisite {
  stage: string; workspaceId: string; field: string | null; entry: string; host: PackageCapability;
  code: string; message: string;
}

const publicExportRule = "API-015";
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0;

function exportTargets(value: unknown, conditions: string[] = [], targets: ExportTarget[] = [], unknown: ExportProblem[] = []) {
  if (value === null) return { targets, unknown };
  if (text(value)) {
    if (value.startsWith("./") && !value.slice(2).split("/").some((part) => !part || part === "." || part === ".." || part === "node_modules")) {
      targets.push({ target: value, conditions });
    } else unknown.push({ conditions, reason: "The export target is not a safe package-relative path." });
    return { targets, unknown };
  }
  if (Array.isArray(value)) {
    if (value.length === 0) unknown.push({ conditions, reason: "The export target fallback array is empty." });
    for (const candidate of value) exportTargets(candidate, conditions, targets, unknown);
    return { targets, unknown };
  }
  if (object(value)) {
    if (Object.keys(value).length === 0) unknown.push({ conditions, reason: "The conditional export has no branches." });
    for (const [condition, candidate] of Object.entries(value)) {
      exportTargets(candidate, [...conditions, condition], targets, unknown);
    }
    return { targets, unknown };
  }
  unknown.push({ conditions, reason: "The export target or condition branch is not a string, null, array, or condition map." });
  return { targets, unknown };
}

function matchesPattern(pattern: string, value: string) {
  const wildcard = pattern.indexOf("*");
  if (wildcard < 0) return pattern === value;
  const prefix = pattern.slice(0, wildcard);
  const suffix = pattern.slice(wildcard + 1);
  return value.startsWith(prefix) && value.endsWith(suffix) && value.length >= prefix.length + suffix.length;
}

function selectedExport(entries: ExportEntry[], key: string) {
  const exact = entries.find((entry) => entry.key === key);
  if (exact) return exact;
  return entries.filter((entry) => entry.key.includes("*") && matchesPattern(entry.key, key))
    .sort((left, right) => {
      const baseLength = (entry: ExportEntry) => entry.key.slice(0, entry.key.indexOf("*")).length;
      return baseLength(right) - baseLength(left) || right.key.length - left.key.length || left.key.localeCompare(right.key);
    })[0] ?? null;
}

function packageTargetPath(root: string, target: string) {
  if (!target.startsWith("./")) return null;
  const relative = target.slice(2);
  if (relative.split("/").some((part) => !part || part === "." || part === ".." || part === "node_modules")) return null;
  return path.posix.join(root === "." ? "" : root, relative);
}

function expandPackageManifestExports({ node, inventory, unknown }: {
  node: WorkspaceNode; inventory: ContractInventory; unknown: UnresolvedContract[];
}) {
  const exports = node.manifest?.exports;
  if (exports === undefined) return [];
  const subpathMap = object(exports) && Object.keys(exports).some((key) => key === "." || key.startsWith("./"));
  const rawEntries: [string, unknown][] = subpathMap ? Object.entries(exports) : [[".", exports]];
  const entries: ExportEntry[] = [];
  for (const [key, value] of rawEntries) {
    if (key !== "." && !key.startsWith("./")) {
      unknown.push({ rule: publicExportRule, stage: "package-contract-exports", workspaceId: node.id, owner: node.owner,
        field: node.manifestPath, exportKey: key, reason: "The exports map mixes public subpath keys with condition keys." });
      continue;
    }
    if ((key.match(/\*/g) ?? []).length > 1) {
      unknown.push({ rule: publicExportRule, stage: "package-contract-exports", workspaceId: node.id, owner: node.owner,
        field: node.manifestPath, exportKey: key, reason: "Only one wildcard in an export key can be expanded." });
      continue;
    }
    const parsed = exportTargets(value);
    for (const item of parsed.unknown) unknown.push({ rule: publicExportRule, stage: "package-contract-exports",
      workspaceId: node.id, owner: node.owner, field: node.manifestPath, exportKey: key,
      conditions: item.conditions, reason: item.reason });
    entries.push({ key, closed: parsed.targets.length === 0 && parsed.unknown.length === 0, targets: parsed.targets });
  }

  const files = [...new Set([...(inventory?.files ?? []).map(({ path: filename }) => filename), ...(inventory?.assetFiles ?? [])])]
    .filter((filename) => node.root === "." || filename.startsWith(`${node.root}/`));
  const facts = [];
  for (const entry of entries) {
    if (!entry.key.includes("*")) {
      if (!entry.closed && entry.targets.length > 0) facts.push({ workspaceId: node.id, key: entry.key, manifestKey: entry.key,
        targets: entry.targets });
      continue;
    }
    const keyWildcard = entry.key.indexOf("*");
    for (const { target, conditions } of entry.targets) {
      if ((target.match(/\*/g) ?? []).length !== 1) {
        unknown.push({ rule: publicExportRule, stage: "package-contract-exports", workspaceId: node.id, owner: node.owner,
          field: node.manifestPath, exportKey: entry.key, conditions, reason: "A wildcard export target must contain exactly one expansion marker." });
        continue;
      }
      const targetPath = packageTargetPath(node.root, target);
      if (!targetPath) {
        unknown.push({ rule: publicExportRule, stage: "package-contract-exports", workspaceId: node.id, owner: node.owner,
          field: node.manifestPath, exportKey: entry.key, conditions, reason: "The wildcard export target cannot be mapped safely inside its package." });
        continue;
      }
      const targetWildcard = targetPath.indexOf("*");
      const prefix = targetPath.slice(0, targetWildcard);
      const suffix = targetPath.slice(targetWildcard + 1);
      const matched = files.map((filename) => ({ filename, capture: filename.startsWith(prefix) && filename.endsWith(suffix) &&
        filename.length >= prefix.length + suffix.length ? filename.slice(prefix.length, filename.length - suffix.length) : null }))
        .filter(({ capture }) => capture !== null && capture.length > 0);
      if (!matched.length) {
        unknown.push({ rule: publicExportRule, stage: "package-contract-exports", workspaceId: node.id, owner: node.owner,
          field: node.manifestPath, exportKey: entry.key, conditions,
          reason: "No observed package file matches this wildcard target; generated or ignored artifacts may be omitted." });
        continue;
      }
      for (const { filename, capture } of matched) {
        const key = `${entry.key.slice(0, keyWildcard)}${capture}${entry.key.slice(keyWildcard + 1)}`;
        const selected = selectedExport(entries, key);
        if (selected !== entry || selected.closed) continue;
        facts.push({ workspaceId: node.id, key, manifestKey: entry.key, targets: [{ target: `./${path.posix.relative(node.root === "." ? "" : node.root, filename)}`, conditions }] });
      }
    }
  }
  return [...new Map(facts.map((fact) => [`${fact.workspaceId}\0${fact.key}`, fact])).values()];
}

interface ContractEntry extends Resolution {
  workspaceId: string;
  key: string;
  entry: NonNullable<WorkspaceNode["packageContract"]>["entries"][string];
  host: PackageCapability;
  resolverHost: "node" | "browser";
  explicitSource: string;
}

type ProductionRoot = Pick<WorkspaceInventory["files"][number], "workspaceId" | "owner" | "path" | "host">;
type DeclarationFacts = ReturnType<typeof collectPublicDeclarationFacts>;
interface PackageContractFacts extends Omit<DeclarationFacts, "unknown"> {
  entries: ContractEntry[];
  declarationEntries: ContractEntry[];
  publicExports: ReturnType<typeof expandPackageManifestExports>;
  prerequisites: Prerequisite[];
  unknown: (DeclarationFacts["unknown"][number] | UnresolvedContract)[];
  browserRoots: ProductionRoot[];
  productionRoots: ProductionRoot[];
  testOnlyPaths: string[];
}

/** Resolve declared entries per host; source mapping never substitutes for built artifacts. */
export function collectPackageContractFacts({ root, inventory, resolver }: {
  root: string; inventory: ContractInventory; resolver: Resolver;
}): PackageContractFacts {
  const entries = [];
  const declarationEntries = [];
  const prerequisites: Prerequisite[] = [];
  const unknown: UnresolvedContract[] = [];
  const publicExports = [];
  const applicationSources = new Map((inventory?.nodes ?? []).filter((node) => node.sourceRoot)
    .map((node) => [node.id, node.sourceRoot]));
  const productionRoots = (inventory?.files ?? []).filter((file) => !file.testOnly &&
    ["application", "business-unit"].includes(file.owner?.kind ?? "") &&
    file.path.startsWith(`${applicationSources.get(file.workspaceId)}/`)).flatMap((file) =>
    (file.hosts ?? [file.host]).map((host) => ({ workspaceId: file.workspaceId, owner: file.owner, path: file.path, host })));
  const browserRoots = productionRoots.filter((file) => file.host === "browser");
  const testOnlyPaths = (inventory?.files ?? []).filter((file) => file.testOnly === true).map((file) => file.path);
  const observedPaths = new Set<string>();
  const record = (resolution: Resolution, node: WorkspaceNode, key: string, host: PackageCapability, stage: string) => {
    if (resolution.target) observedPaths.add(resolution.target);
    if (resolution.installedManifest) observedPaths.add(resolution.installedManifest);
    const fields = { stage, workspaceId: node.id, entry: key, host, field: resolution.target ?? node.manifestPath };
    if (["missing-artifact", "blocked", "unresolved"].includes(resolution.status)) {
      prerequisites.push({ ...fields, code: resolution.status,
        message: resolution.reason ?? `Public package entry ${key} is ${resolution.status}. Build/install prerequisites explicitly.` });
    } else if (resolution.status === "unknown") {
      unknown.push({ rule: "package-contract-graph", ...fields, reason: resolution.reason ?? "Public entry could not be resolved." });
    }
  };
  for (const node of inventory?.nodes ?? []) {
    const contract = node.packageContract;
    if (node.owner?.kind !== "package" || node.managed !== true || node.packagePolicy?.enabled === false || !contract) continue;
    if (object(contract.entries) && Object.keys(contract.entries).length > 0) {
      publicExports.push(...expandPackageManifestExports({ node, inventory, unknown }));
    }
    for (const [key, entry] of Object.entries(contract.entries)) {
      const source = path.posix.join(node.root, entry.source);
      const hosts = entry.capabilities;
      for (const host of hosts) {
        const resolverHost: "node" | "browser" = host === "tooling" ? "node" : host;
        const specifier = `${node.manifest.name}${key === "." ? "" : key.slice(1)}`;
        const resolution = resolver.resolve({ path: `${node.root}/package.json`, specifier, kind: entry.kind === "types" ? "type" : "value", host: resolverHost });
        entries.push({ workspaceId: node.id, key, entry, host, resolverHost, explicitSource: source, ...resolution });
        record(resolution, node, key, host, "package-contract-entries");
        if (["types", "runtime"].includes(entry.kind) && (contract.kind === "contracts" || contract.distribution === "publishable")) {
          const types = resolver.resolve({ path: `${node.root}/package.json`, specifier, kind: "type", host: resolverHost });
          declarationEntries.push({ workspaceId: node.id, key, entry, host, resolverHost, explicitSource: source, ...types });
          record(types, node, key, host, "package-contract-declarations");
        }
      }
    }
  }
  const declarations = collectPublicDeclarationFacts({ root, inventory, declarationEntries });
  return { entries, declarationEntries, declarationEdges: declarations.declarationEdges, typeLeaks: declarations.typeLeaks, publicExports,
    prerequisites, errors: declarations.errors, unknown: [...unknown, ...declarations.unknown], browserRoots, productionRoots,
    testOnlyPaths, observedPaths: [...new Set([...observedPaths, ...declarations.observedPaths])].sort() };
}
