import { packageFeaturePolicy } from "#src/features/architecture/domain/package-layers.js";
import { packagePortReference, packagePortReferences, packagePortSources } from "#src/features/architecture/domain/package-ports.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { composeRuleApplications } from "#src/features/rules/domain/rule-applications.js";

const definitions = Object.values(lintMessageRegistry).flatMap(Object.values);

export function packagePortApplications(pkg, rules, reference) {
  if (!reference) return packagePortReferences(pkg).flatMap((entry) => packagePortApplications(pkg, rules, entry));
  const sources = packagePortSources(pkg, reference);
  if (!sources.length) return [];
  return composeRuleApplications({ definitions, sources, rules }).applications.map((application) => ({
    ...application, repositoryOwner: pkg.owner, repositoryScope: reference.repositoryScope,
  }));
}

export function packagePortOptions(pkg, location, controls, rules) {
  const { feature } = location.scope;
  const policy = packageFeaturePolicy(pkg.policy, feature);
  const needsFeature = !feature && Object.values(policy.layers).some((path) => path.includes("{feature}"));
  const enabled = policy.portsAndAdapters === true;
  const layout = policy.portsAndAdaptersLayout ?? null;
  const eligible = policy.enabled && policy.layout === "layered";
  const choices = [
    { id: "ports-and-adapters", label: "Ports and adapters", current: enabled,
      description: "Use application-owned ports and keep concrete package adapters private.",
      affects: ["application", "infrastructure", "composition"], values: [false, true] },
    { id: "ports-and-adapters-layout", label: "Ports and adapters layout", current: layout,
      description: "Choose flat directories or split the package's ports and adapters by direction.",
      affects: ["application", "infrastructure"], values: ["flat", "directional"] },
  ];
  const availability = (value) => {
    const reasons = [];
    if (value !== false && needsFeature) reasons.push({ code: "package-feature-required",
      message: "Select a declared package feature to configure its ports and adapters." });
    else if (value !== false && !eligible) reasons.push({ code: "layered-package-required",
      message: "Enable package policy and select the layered package layout." });
    else if (typeof value === "string" && !enabled) reasons.push({ code: "extension-disabled",
      message: "Enable ports and adapters for this package first." });
    return { value, available: !reasons.length, reasons };
  };
  const previews = new Map();
  const preview = (value) => {
    if (!value || !availability(value).available) return [];
    const selected = value === true ? layout ?? "flat" : value;
    if (!previews.has(selected)) {
      const patch = { portsAndAdapters: true, portsAndAdaptersLayout: selected };
      const candidate = { ...pkg, policy: { ...pkg.policy, ...(feature ? { features: { [feature]: patch } } : patch) } };
      previews.set(selected, packagePortApplications(candidate, rules, packagePortReference(candidate, feature))
        .map(({ id, ruleId, controls: configuration, applicability }) => ({ id, ruleId, controls: configuration, applicability })));
    }
    return previews.get(selected);
  };
  return {
    apiVersion: "monoatlas.package-architecture-options/v1",
    decisions: choices.map(({ id, label, description, current, affects, values }) => ({
      id, label, description, current: { value: current, source: "architecture" },
      module: "ports-and-adapters", scope: "package", affects, options: values.map(availability),
    })),
    options: { scope: location.scope, choices: choices.map(({ id, label, description, current, values }) => ({
      id, label, description, current, source: "architecture",
      options: values.map((value) => ({ ...availability(value), source: "architecture", description,
        ruleApplications: preview(value) })),
    })) },
    context: { path: location.path, role: location.role, module: "ports-and-adapters" }, controls,
  };
}
