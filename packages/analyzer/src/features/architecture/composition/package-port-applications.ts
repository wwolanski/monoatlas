import { packageFeaturePolicy } from "#src/features/architecture/domain/package-layers.js";
import { packagePortReference, packagePortReferences, packagePortSources } from "#src/features/architecture/domain/package-ports.js";
import type { PackageArchitectureOptions, RepositoryLocation, RepositoryModel, RepositoryRuleApplication } from "#src/features/architecture/domain/repository-model.types.js";
import { composeRuleApplications, lintMessageRegistry } from "#src/features/rules/index.js";

type Package = RepositoryModel["packages"][number];
type Rules = Parameters<typeof composeRuleApplications>[0]["rules"];
type Selection = boolean | "flat" | "directional";

const definitions = Object.values(lintMessageRegistry).flatMap((category) => Object.values(category));

export function packagePortApplications(pkg: Package, rules: Rules, reference?: ReturnType<typeof packagePortReference>): RepositoryRuleApplication[] {
  if (!reference) return packagePortReferences(pkg).flatMap((entry) => packagePortApplications(pkg, rules, entry));
  const sources = packagePortSources(pkg, reference);
  if (!sources.length) return [];
  return composeRuleApplications({ definitions, sources, rules }).applications.map((application) => ({
    ...application, repositoryOwner: pkg.owner, repositoryScope: reference.repositoryScope,
  }));
}

export function packagePortOptions(pkg: Package, location: RepositoryLocation, controls: readonly RepositoryRuleApplication[], rules: Rules): PackageArchitectureOptions {
  const scope = location.scope as PackageArchitectureOptions["options"]["scope"];
  const { feature } = scope;
  const policy = packageFeaturePolicy(pkg.policy, feature);
  const needsFeature = !feature && Object.values(policy.layers).some((path) => path.includes("{feature}"));
  const enabled = policy.portsAndAdapters === true;
  const layout = policy.portsAndAdaptersLayout ?? null;
  const eligible = policy.enabled && (policy.layout === "layered" || policy.layout === "feature-layered");
  const choices = [
    { id: "ports-and-adapters", label: "Ports and adapters", current: enabled,
      description: "Use application-owned ports and keep concrete package adapters private.",
      affects: ["application", "infrastructure", "composition"], values: [false, true] },
    { id: "ports-and-adapters-layout", label: "Ports and adapters layout", current: layout,
      description: "Choose flat directories or split the package's ports and adapters by direction.",
      affects: ["application", "infrastructure"], values: ["flat", "directional"] },
  ] as const;
  const availability = (value: Selection) => {
    const reasons = [];
    if (value !== false && needsFeature) reasons.push({ code: "package-feature-required",
      message: "Select a declared package feature to configure its ports and adapters." });
    else if (value !== false && !eligible) reasons.push({ code: "layered-package-required",
      message: "Enable package policy and select a layered package layout." });
    else if (typeof value === "string" && !enabled) reasons.push({ code: "extension-disabled",
      message: "Enable ports and adapters for this package first." });
    return { value, available: !reasons.length, reasons };
  };
  const previews = new Map<string, Pick<RepositoryRuleApplication, "id" | "ruleId" | "controls" | "applicability">[]>();
  const preview = (value: Selection) => {
    if (!value || !availability(value).available) return [];
    const selected = value === true ? layout ?? "flat" : value;
    if (!previews.has(selected)) {
      const patch = { portsAndAdapters: true, portsAndAdaptersLayout: selected } as const;
      const candidate = { ...pkg, policy: { ...pkg.policy, ...(feature ? { features: { ...pkg.policy.features, [feature]: { ...pkg.policy.features?.[feature], ...patch } } } : patch) } };
      previews.set(selected, packagePortApplications(candidate, rules, packagePortReference(candidate, feature))
        .map(({ id, ruleId, controls: configuration, applicability }) => ({ id, ruleId, controls: configuration, applicability })));
    }
    return previews.get(selected)!;
  };
  return {
    apiVersion: "monoatlas.package-architecture-options/v1",
    decisions: choices.map(({ id, label, description, current, affects, values }) => ({
      id, label, description, current: { value: current, source: "architecture" },
      module: "ports-and-adapters", scope: "package", affects, options: values.map(availability),
    })),
    options: { scope, choices: choices.map(({ id, label, description, current, values }) => ({
      id, label, description, current, source: "architecture",
      options: values.map((value) => ({ ...availability(value), source: "architecture", description,
        ruleApplications: preview(value) })),
    })) },
    context: { path: location.path, role: location.role, module: "ports-and-adapters" }, controls,
  };
}
