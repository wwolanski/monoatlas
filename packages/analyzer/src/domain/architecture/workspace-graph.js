import { evaluatePackageContractGraph } from "#src/domain/architecture/package-contract-graph.js";
import { typeDeclarationPackageName } from "#src/domain/architecture/type-declaration-package.js";

const RULE = Object.freeze({
  unlisted: "DEPS-003",
  cycles: "DEPS-005",
  productionDependency: "DEPS-015",
  privatePackageImport: "BOUNDARY-017",
  forbiddenPackageDependency: "BOUNDARY-018",
  applicationDependency: "BOUNDARY-043",
  packageApplicationDependency: "BOUNDARY-044",
});

const dependencySections = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
const productionSections = ["dependencies", "peerDependencies", "optionalDependencies"];
const managedOwner = (owner) => owner?.kind === "application" || owner?.kind === "business-unit" || owner?.kind === "package";
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value) => typeof value === "string" && value.length > 0;

function declaredIn(manifest, sections, packageName) {
  return object(manifest) && sections.some((section) => object(manifest[section]) && Object.hasOwn(manifest[section], packageName));
}

function hasDeclaredTypeProvider(edge, manifest) {
  const provider = edge.declarationProvider;
  if (edge.kind !== "type" || edge.runtime !== "erased" || provider?.kind !== "types" || !text(edge.packageName) || !text(provider.packageName)) return false;
  return provider.packageName === typeDeclarationPackageName(edge.packageName) && text(provider.installedVersion) &&
    text(provider.installedManifest) && declaredIn(manifest, dependencySections, provider.packageName);
}

function finding(ruleId, edge, details, chain) {
  return {
    ruleId,
    path: text(edge?.path) ? edge.path : "",
    ...(Number.isInteger(edge?.line) && edge.line > 0 ? { line: edge.line } : {}),
    ...(Number.isInteger(edge?.column) && edge.column > 0 ? { column: edge.column } : {}),
    details,
    ...(chain ? { chain } : {}),
  };
}

function pathForCycle(edges) {
  return edges[edges.length - 1];
}

function canonicalCycle(nodes) {
  const body = nodes.slice(0, -1);
  if (body.length === 0) return null;
  const rotations = body.map((_, index) => [...body.slice(index), ...body.slice(0, index)]);
  rotations.sort((left, right) => left.join("\u0000").localeCompare(right.join("\u0000")));
  return rotations[0].join("\u0000");
}

export function runtimeCycles(nodes, edges) {
  const selected = new Set([...nodes].filter(([, node]) => node.managed === true && managedOwner(node.owner)).map(([id]) => id));
  const adjacency = new Map([...selected].map((id) => [id, []]));
  for (const edge of edges) {
    if ((edge.runtime ?? edge.kind) !== "value" || edge.status !== "resolved" || edge.fromWorkspaceId === edge.toWorkspaceId ||
        !adjacency.has(edge.fromWorkspaceId) || !adjacency.has(edge.toWorkspaceId)) continue;
    adjacency.get(edge.fromWorkspaceId).push(edge);
  }
  const findings = [];
  const seen = new Set();
  const state = new Map();
  const stack = [];
  const route = [];
  const visit = (current) => {
    state.set(current, 1);
    stack.push(current);
    for (const edge of adjacency.get(current) ?? []) {
      const repeatedAt = stack.indexOf(edge.toWorkspaceId);
      if (repeatedAt >= 0) {
        const cycleNodes = [...stack.slice(repeatedAt), edge.toWorkspaceId];
        const key = canonicalCycle(cycleNodes);
        if (key && !seen.has(key)) {
          seen.add(key);
          const cycleEdges = [...route.slice(repeatedAt), edge];
          const label = cycleNodes.join(" -> ");
          const steps = cycleEdges.map((item) => ({ path: item.path, line: item.line, specifier: item.specifier, target: item.target,
            from: item.fromWorkspaceId, to: item.toWorkspaceId, conditions: item.conditions ?? [] }));
          findings.push({ ...finding(RULE.cycles, pathForCycle(cycleEdges), `Runtime workspace dependency cycle: ${label}. Move the shared contract or behavior into a lower-level package.`, cycleNodes), steps });
        }
        continue;
      }
      if (state.get(edge.toWorkspaceId) === 2) continue;
      route.push(edge);
      visit(edge.toWorkspaceId);
      route.pop();
    }
    stack.pop();
    state.set(current, 2);
  };
  for (const start of adjacency.keys()) {
    if (!state.has(start)) visit(start);
  }
  return findings;
}

function packageAllowedDependencies(node) {
  if (Array.isArray(node?.allowedDependencies) && node.allowedDependencies.every(text)) return node.allowedDependencies;
  const policy = node?.packagePolicy ?? node?.policy ?? node?.manifest?.repoatlas?.packagePolicy;
  if (Array.isArray(policy?.allowedDependencies) && policy.allowedDependencies.every(text)) return policy.allowedDependencies;
  return null;
}

function packagePolicy(node) {
  return node?.packagePolicy ?? node?.policy ?? node?.manifest?.repoatlas?.packagePolicy ?? null;
}

function packagePolicyEnabled(node) {
  return packagePolicy(node)?.enabled !== false;
}

function knownManifestEdge(edge) {
  return ["resolved", "unresolved", "blocked", "missing-artifact"].includes(edge.status);
}

function knownOwnedTarget(edge) {
  return edge.status === "resolved" || (edge.status === "missing-artifact" && text(edge.sourceTarget));
}

/** Evaluate fixed workspace contracts from an already-resolved dependency graph. Unknown facts stay unknown. */
export function evaluateWorkspaceGraphResult(graph) {
  if (!object(graph) || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) return { findings: [], unknown: [] };
  const nodes = new Map(graph.nodes.filter((node) => object(node) && text(node.id)).map((node) => [node.id, node]));
  const edges = graph.edges.filter((edge) => object(edge));
  const findings = [];

  for (const edge of edges) {
    if (!knownManifestEdge(edge)) continue;
    const from = nodes.get(edge.fromWorkspaceId);
    const to = nodes.get(edge.toWorkspaceId);
    const importerIsManaged = from && from.managed !== false && (edge.fromWorkspaceId === "$root" || managedOwner(from.owner));
    const sameWorkspaceReference = edge.fromWorkspaceId === edge.toWorkspaceId;
    if (text(edge.packageName) && importerIsManaged && !sameWorkspaceReference && object(from.manifest) &&
        !declaredIn(from.manifest, dependencySections, edge.packageName) && !hasDeclaredTypeProvider(edge, from.manifest)) {
      findings.push(finding(RULE.unlisted, edge, `Package "${edge.packageName}" is imported but is not declared in the importing workspace manifest. Declare it in the manifest section appropriate to its use.`));
    }

    if (text(edge.packageName) && !sameWorkspaceReference && from?.managed === true && managedOwner(from.owner) &&
        (edge.runtime ?? edge.kind) === "value" && edge.testOnly !== true && edge.toolingConfig !== true && object(from.manifest) &&
        declaredIn(from.manifest, ["devDependencies"], edge.packageName) &&
        !declaredIn(from.manifest, productionSections, edge.packageName)) {
      findings.push(finding(RULE.productionDependency, edge, `Production value import "${edge.packageName}" is declared only as a devDependency. Declare the runtime contract in dependencies, or use a role-appropriate peerDependencies or optionalDependencies entry.`));
    }

    const targetPackageName = text(edge.packageName) ? edge.packageName : text(to?.manifest?.name) ? to.manifest.name : null;
    if ((edge.status === "resolved" || edge.status === "blocked") && edge.fromWorkspaceId !== edge.toWorkspaceId &&
        to?.managed === true && to.owner?.kind === "package" && packagePolicyEnabled(to) &&
        packagePolicy(to)?.enforcePublicImports !== false && edge.public === false) {
      findings.push(finding(RULE.privatePackageImport, edge, `Import "${edge.specifier ?? targetPackageName ?? to.owner.packageId ?? edge.toWorkspaceId}" resolves to private source of package "${targetPackageName ?? to.owner.packageId ?? edge.toWorkspaceId}". Use a declared public package entry.`));
    }

    if (edge.status === "resolved" && targetPackageName && !sameWorkspaceReference && from?.managed === true && from.owner?.kind === "package" &&
        packagePolicyEnabled(from) && to?.managed === true && to.owner?.kind === "package") {
      const allowed = packageAllowedDependencies(from);
      if (allowed && !allowed.includes(targetPackageName)) {
        findings.push(finding(RULE.forbiddenPackageDependency, edge, `Package "${from.owner.packageId ?? from.manifest?.name ?? edge.fromWorkspaceId}" depends on "${targetPackageName}", which is outside its allowed package dependencies.`));
      }
    }

    const fromApp = from?.managed === true && (from.owner?.kind === "application" || from.owner?.kind === "business-unit");
    const toApp = to?.managed === true && (to.owner?.kind === "application" || to.owner?.kind === "business-unit");
    const fromApplicationId = from?.owner?.applicationId ?? edge.fromOwner?.applicationId;
    const toApplicationId = to?.owner?.applicationId ?? edge.toOwner?.applicationId;
    if (knownOwnedTarget(edge) && fromApp && toApp && fromApplicationId !== toApplicationId) {
      findings.push(finding(RULE.applicationDependency, edge, `Application source must not depend on source owned by another application (${edge.fromOwner?.applicationId ?? from.owner.applicationId} → ${edge.toOwner?.applicationId ?? to.owner.applicationId}). Move shared contracts into a package consumed by both applications.`));
    }

    if (knownOwnedTarget(edge) && from?.managed === true && from.owner?.kind === "package" && toApp) {
      findings.push(finding(RULE.packageApplicationDependency, edge, `Package source must not depend on application source (${edge.fromOwner?.packageId ?? from.owner.packageId ?? edge.fromWorkspaceId} → ${edge.toOwner?.applicationId ?? to.owner.applicationId}). Move reusable contracts or behavior into a package.`));
    }
  }

  findings.push(...runtimeCycles(nodes, edges));
  const packageContracts = evaluatePackageContractGraph(graph);
  findings.push(...packageContracts.findings);
  return { findings, unknown: packageContracts.unknown };
}

export function evaluateWorkspaceGraph(graph) {
  return evaluateWorkspaceGraphResult(graph).findings;
}
