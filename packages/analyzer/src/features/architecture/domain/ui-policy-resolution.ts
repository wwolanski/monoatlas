import { portableScopes } from "#src/features/architecture/domain/portable-architecture.js";
import type { RepositoryModel, RepositoryOwner, RepositoryScope } from "#src/features/architecture/domain/repository-model.types.js";
import type { StyleIntegrityContract, StyleIntegrityScope } from "#src/features/architecture/domain/style-integrity-policy.types.js";
import type { UiDomContracts, UiPolicyScope, UiStyleIntegrity } from "#src/features/architecture/domain/ui-presentation-policy.types.js";
type Source = { ruleId: string; scope: "repository"; owner: "repository"; applicability: "applicable"; target: { id: string; owner: string; paths: string[]; excludedPaths?: string[] }; parameters: { decision: unknown; scope: { owner: string; paths: readonly string[]; excludedPaths?: string[] }[] }; origins: { kind: string; id: string; owner: string; effectId: string }[] };
type Owner = { id: string; root: string; paths: string[]; owner: RepositoryOwner; scope: RepositoryScope; decisions: Record<string, unknown>; rules: Record<string, unknown>; ui: boolean };
const join = (root: string, child: string) => [root, child].filter((part) => part && part !== ".").join("/").replace(/\/+/g, "/") || ".";
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** Resolve declarations once for consumers, keeping every path repository-relative. */
export function resolveUiPolicyDeclarations(model: RepositoryModel): ReturnType<typeof resolveUiPolicyDeclarationsImpl> {
  return resolveUiPolicyDeclarationsImpl(model);
}

function resolveUiPolicyDeclarationsImpl(model: RepositoryModel) {
  if (!hasUiPolicyDeclarations(model)) return { groups: [], catalog: [], audits: [], ownerScopes: [] };
  const owners = collectUiPolicyOwners(model);
  const byId = new Map(owners.map((owner) => [owner.id, owner]));
  const exclusions = (target: Owner) => owners.filter((entry) => entry.id !== target.id && entry.root !== target.root && entry.root.startsWith(`${target.root === "." ? "" : `${target.root}/`}`)).map((entry) => entry.root);
  const resolvePaths = (root: string, paths: readonly string[]) => paths.map((p) => {
    if (p.startsWith("/") || p.split("/").includes("..")) throw new TypeError(`Invalid UI policy path ${p} in ${root}`);
    return join(root, p);
  });
  const resolveScope = (s: UiPolicyScope): StyleIntegrityScope => {
    const owner = byId.get(s.owner);
    if (!owner) throw new TypeError(`Unknown UI policy owner ${s.owner}`);
    const paths = resolvePaths(owner.root, s.paths);
    for (const [index, resolved] of paths.entries()) {
      if (s.paths[index] === ".") continue;
      const nested = owners.find((entry) => entry.id !== owner.id && entry.root !== owner.root && entry.root.startsWith(owner.root === "." ? "" : `${owner.root}/`) && (resolved === entry.root || resolved.startsWith(`${entry.root}/`)));
      if (nested) throw new TypeError(`UI policy path ${resolved} belongs to ${nested.id}, not ${owner.id}`);
    }
    const excludedPaths = exclusions(owner);
    return { owner: owner.id, paths, ...(excludedPaths.length ? { excludedPaths } : {}) };
  };
  const normalize = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(normalize);
    if (!value || typeof value !== "object") return value;
    const obj = record(value);
    if (typeof obj.owner === "string" && Array.isArray(obj.paths) && obj.paths.every((part): part is string => typeof part === "string")) return resolveScope({ owner: obj.owner, paths: obj.paths });
    return Object.fromEntries(Object.entries(obj).map(([key, item]) => [key, normalize(item)]));
  };
  return resolveUiPolicyOwners({ owners, byId, exclusions, resolvePaths, resolveScope, normalize });
}

function collectUiPolicyOwners(model: RepositoryModel): Owner[] {
  const owners: Owner[] = [];
  for (const app of model.applications) {
    if (!app.architecture) continue;
    const architecture = record(app.architecture);
    const features = record(architecture.features);
    if (app.profile.id === "node-server") {
      owners.push({ id: `application:${app.id}`, root: app.root, paths: [app.paths.source], owner: app.owner, scope: { kind: "application", applicationId: app.id }, decisions: { "typed-switch-exhaustiveness": architecture.typedSwitchExhaustiveness }, rules: { ...record(model.tooling.rules), ...app.rules }, ui: false });
      continue;
    }
    const rules = { ...record(model.tooling.rules), ...app.rules };
    owners.push({ id: `application:${app.id}`, root: app.root, paths: [app.paths.source], owner: app.owner, scope: { kind: "application", applicationId: app.id }, decisions: record(architecture.decisions), rules, ui: true });
    for (const unit of app.units) owners.push({ id: `business-unit:${app.id}:${unit.id}`, root: unit.path, paths: [unit.path], owner: unit.owner, scope: { kind: "business-unit", applicationId: app.id, unitId: unit.id }, decisions: record(record(features[unit.id]).decisions), rules, ui: true });
  }
  for (const pkg of model.packages) {
    const scopes = pkg.policy.enabled ? portableScopes({ pkg }) : [];
    const parent = pkg.policy.portable;
    owners.push({ id: `package:${pkg.id}`, root: pkg.root, paths: parent?.sourceRoots.length ? parent.sourceRoots.map((p) => join(pkg.root, p)) : [pkg.root], owner: pkg.owner, scope: { kind: "package", packageId: pkg.id }, decisions: { ...record(parent?.decisions), "typed-switch-exhaustiveness": record(pkg.policy).typedSwitchExhaustiveness }, rules: record(model.tooling.rules), ui: Boolean(pkg.policy.enabled && parent?.extensions.ui) });
    for (const s of scopes) {
      if (!pkg.policy.features || !Object.hasOwn(pkg.policy.features, s.name)) continue;
      owners.push({ id: `package:${pkg.id}:${s.name}`, root: s.root, paths: [s.root], owner: { kind: "package", packageId: pkg.id, workspaceId: pkg.workspaceId, feature: s.name }, scope: { kind: "package", packageId: pkg.id, feature: s.name }, decisions: { ...record(s.portable?.decisions), "typed-switch-exhaustiveness": record(pkg.policy.features[s.name]).typedSwitchExhaustiveness }, rules: record(model.tooling.rules), ui: Boolean(s.portable?.extensions.ui) });
    }
  }
  return owners;
}

function resolveUiPolicyOwners({ owners, byId, exclusions, resolvePaths, resolveScope, normalize }: {
  owners: Owner[]; byId: Map<string, Owner>; exclusions: (owner: Owner) => string[];
  resolvePaths: (root: string, paths: readonly string[]) => string[];
  resolveScope: (scope: UiPolicyScope) => StyleIntegrityScope; normalize: (value: unknown) => unknown;
}) {
  const catalog: StyleIntegrityContract[] = [];
  const audits: Array<{ owner: string; paths: readonly string[]; excludedPaths: readonly string[]; workspaceId: string }> = [];
  const pending: Array<{ owner: Owner; target: Owner; source: Source }> = [];
  const add = (owner: Owner, target: Owner, ruleId: string, decision: unknown, paths: readonly string[]) => {
    const excludedPaths = exclusions(target);
    const scope = [{ owner: target.id, paths, ...(excludedPaths.length ? { excludedPaths } : {}) }];
    const decisionId = ruleId === "BOUNDARY-074" ? "ui-presentation-policy" : ruleId === "BOUNDARY-075" ? "ui-host-preferences" : ruleId === "TYPESCRIPT-008" ? "typed-switch-exhaustiveness" : ["STYLE-007", "STYLE-008", "STYLE-009", "STYLE-016", "STYLE-017"].includes(ruleId) ? "ui-style-integrity" : "ui-dom-contracts";
    const effectId = ({ "STYLE-007": "style-module-exports", "STYLE-008": "style-custom-properties", "STYLE-009": "style-behavioral-selectors", "STYLE-010": "style-contract-read-attributes", "STYLE-011": "style-contract-read-custom-properties", "STYLE-012": "style-contract-read-containers", "STYLE-013": "style-contract-write-attributes", "STYLE-014": "style-contract-write-custom-properties", "STYLE-015": "style-contract-write-containers", "STYLE-016": "style-unused-private-exports", "STYLE-017": "style-cascade-conflicts", "BOUNDARY-074": "presentation-signals", "BOUNDARY-075": "host-preference-keys", "TYPESCRIPT-008": "typed-switch-exhaustiveness" } as Record<string, string>)[ruleId];
    pending.push({ owner, target, source: { ruleId, scope: "repository", owner: "repository", applicability: "applicable", target: { id: ruleId, owner: target.id, paths: [...paths], ...(excludedPaths.length ? { excludedPaths } : {}) }, parameters: { decision, scope }, origins: [{ kind: "decision", id: decisionId, owner: owner.id, effectId }] } });
  };
  for (const owner of owners) {
    const style = owner.decisions["ui-style-integrity"] as UiStyleIntegrity | null | undefined;
    if (owner.ui && style) {
      const decision = normalize(style);
      if (style.inventoryAudit) audits.push({ owner: owner.id, paths: owner.paths, excludedPaths: exclusions(owner), workspaceId: "workspaceId" in owner.owner ? owner.owner.workspaceId : "" });
      for (const [rule, selected] of [["STYLE-007", style.moduleExports], ["STYLE-008", style.customProperties], ["STYLE-009", style.behavioralSelectors], ["STYLE-016", style.unusedPrivateExports], ["STYLE-017", style.cascadeConflicts]] as const) if (selected) add(owner, owner, rule, decision, owner.paths);
    }
    const dom = owner.decisions["ui-dom-contracts"] as UiDomContracts | null | undefined;
    if (owner.ui && dom) {
      const decision = normalize(dom);
      for (const [index, item] of dom.definitions.entries()) catalog.push({ ...item, owner: owner.id, origin: { kind: "decision", owner: owner.id, id: "ui-dom-contracts", entry: { section: "definitions", index } }, paths: resolvePaths(owner.root, item.paths), excludedPaths: exclusions(owner), affects: item.affects.map(resolveScope), consumers: item.consumers.map(resolveScope), writers: item.writers.map(resolveScope) });
      for (const [index, item] of dom.external.entries()) catalog.push({ ...item, owner: item.provider, origin: { kind: "external", owner: owner.id, id: "ui-dom-contracts", entry: { section: "external", index } }, paths: [], affects: item.affects.map(resolveScope), consumers: item.consumers.map(resolveScope), writers: item.writers.map(resolveScope) });
      for (const [key, rule] of Object.entries({ readAttributes: "STYLE-010", readCustomProperties: "STYLE-011", readContainers: "STYLE-012", writeAttributes: "STYLE-013", writeCustomProperties: "STYLE-014", writeContainers: "STYLE-015" })) if (dom.enforce[key as keyof typeof dom.enforce]) add(owner, owner, rule, decision, owner.paths);
    }
    for (const [id, rule] of [["ui-presentation-policy", "BOUNDARY-074"], ["ui-host-preferences", "BOUNDARY-075"]] as const) {
      const raw = owner.decisions[id];
      if (!owner.ui || !raw) continue;
      const decision = normalize(raw);
      const affectedByOwner = new Map<string, string[]>();
      for (const affected of (record(decision).affects as UiPolicyScope[] ?? [])) {
        affectedByOwner.set(affected.owner, [...new Set([...(affectedByOwner.get(affected.owner) ?? []), ...affected.paths])].sort());
      }
      for (const [id, paths] of affectedByOwner) {
        const target = byId.get(id);
        if (target) add(owner, target, rule, decision, paths);
      }
    }
    if (owner.decisions["typed-switch-exhaustiveness"] === true) add(owner, owner, "TYPESCRIPT-008", {}, owner.paths);
  }
  const contains = (parent: string, child: string) => parent === "." || child === parent || child.startsWith(`${parent}/`);
  for (const contract of catalog) {
    for (const permission of [...contract.consumers, ...contract.writers]) {
      const permitted = permission.owner === contract.owner
        ? permission.paths.every((p) => contract.paths.some((root) => contains(root, p)))
        : permission.paths.every((p) => contract.affects.some((scope) => scope.owner === permission.owner && scope.paths.some((root) => contains(root, p))));
      if (!permitted) throw new TypeError(`UI contract ${contract.kind}:${contract.name} permission is outside its declared affects for ${permission.owner}`);
    }
  }
  for (let i = 0; i < catalog.length; i++) for (const other of catalog.slice(i + 1)) {
    const current = catalog[i];
    if (current.kind !== other.kind || current.name !== other.name) continue;
    const left = [{ owner: current.owner, paths: current.paths }, ...current.affects];
    const right = [{ owner: other.owner, paths: other.paths }, ...other.affects];
    const localOverlap = current.owner === other.owner && current.paths.some((p) => other.paths.some((q) => contains(p, q) || contains(q, p)));
    if (localOverlap || left.some((a) => right.some((b) => a.owner === b.owner && a.owner !== current.owner && b.owner !== other.owner && a.paths.some((p) => b.paths.some((q) => contains(p, q) || contains(q, p)))))) {
      throw new TypeError(`Conflicting UI contract ${current.kind}:${current.name} from ${current.owner} and ${other.owner}`);
    }
  }
  const canonical = (value: unknown): unknown => Array.isArray(value) ? [...new Map(value.map((item) => { const normalized = canonical(item); return [JSON.stringify(normalized), normalized]; })).values()].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)])) : value;
  const groups = new Map<string, typeof pending>();
  for (const entry of pending) {
    const key = JSON.stringify(canonical([entry.source.ruleId, entry.target.id, entry.source.target.paths]));
    const group = groups.get(key) ?? [];
    if (group.length && JSON.stringify(canonical(group[0].source.parameters)) !== JSON.stringify(canonical(entry.source.parameters))) throw new TypeError(`Conflicting UI policy ${entry.source.ruleId} for ${entry.target.id} from ${group[0].owner.id} and ${entry.owner.id}`);
    group.push(entry);
    groups.set(key, group);
  }
  const ownerScopes = owners.filter((owner) => owner.ui).map((owner) => ({ owner: owner.id, paths: owner.paths, excludedPaths: exclusions(owner), workspaceId: "workspaceId" in owner.owner ? owner.owner.workspaceId : "" }));
  return { groups: [...groups.values()], catalog, audits, ownerScopes };
}

function hasUiPolicyDeclarations(model: RepositoryModel) {
  const selected = (value: unknown) => {
    const decisions = record(value);
    return ["ui-style-integrity", "ui-dom-contracts", "ui-presentation-policy", "ui-host-preferences"].some((id) => decisions[id] != null) || decisions["typed-switch-exhaustiveness"] === true;
  };
  const applicationSelected = model.applications.some((app) => {
    const architecture = record(app.architecture);
    return architecture.typedSwitchExhaustiveness === true || selected(architecture.decisions) ||
      Object.values(record(architecture.features)).some((feature) => selected(record(feature).decisions));
  });
  const packageSelected = model.packages.some((pkg) => pkg.policy.typedSwitchExhaustiveness === true || selected(pkg.policy.portable?.decisions) ||
    Object.values(pkg.policy.features ?? {}).some((feature) => feature.typedSwitchExhaustiveness === true || selected(feature.portable?.decisions)));
  return applicationSelected || packageSelected;
}
