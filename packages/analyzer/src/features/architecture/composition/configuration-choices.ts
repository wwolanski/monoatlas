import type { ConfigurationChoiceDescription, ConfigurationChoiceQuery, ConfigurationResolution } from "#src/features/architecture/composition/configuration-choices.types.js";
import { projectOwnerArchitectureChoices } from "#src/features/architecture/composition/owner-architecture-choices.js";
import { expandArchitectureDefaults, isArchitectureDefaultsConfig } from "#src/features/architecture/domain/architecture-defaults.js";
import type { ArchitectureChoiceOrigin, ResolvedArchitectureChoice } from "#src/features/architecture/domain/architecture-defaults.types.js";
import { catalog } from "#src/features/architecture/domain/catalog-data.js";
import { resolveRepositoryModel } from "#src/features/architecture/domain/repository-model.js";
import type { RepositoryOwner } from "#src/features/architecture/domain/repository-model.types.js";
import { resolveExtensionObligations } from "#src/features/architecture/domain/resolve-extension-obligations.js";
import { configurationSourceAt, type ConfigurationMount } from "#src/features/configuration/sources.js";


function describeOrigin(source: ArchitectureChoiceOrigin | null, mounts: readonly ConfigurationMount[]) {
  return source && { ...source, ...configurationSourceAt(source.keys, mounts), logicalKeys: source.keys };
}

function describeConfigurationChoice(choice: ResolvedArchitectureChoice, mounts: readonly ConfigurationMount[]): ConfigurationChoiceDescription {
  return { ...choice, source: describeOrigin(choice.source, mounts),
    edit: { ...configurationSourceAt(choice.editKeys, mounts), logicalKeys: choice.editKeys } };
}

function describeObligations(owner: RepositoryOwner, choices: readonly ResolvedArchitectureChoice[], mounts: readonly ConfigurationMount[]) {
  return resolveExtensionObligations(owner, choices).map((obligation) => ({
    ...obligation,
    source: describeOrigin(obligation.source, mounts),
    parameters: Object.fromEntries(Object.entries(obligation.parameters).map(([id, choice]) =>
      [id, { value: choice.value, source: describeOrigin(choice.source, mounts) }])),
    execution: { status: "not-run" as const },
  }));
}

function choiceModule(profile: string, choice: Pick<ResolvedArchitectureChoice, "kind" | "id">) {
  if (profile !== "react-client") return null;
  const definition = choice.kind === "extensions" ? catalog.extensions[choice.id] : catalog.decisions[choice.id];
  return definition?.module ?? null;
}

function legacyChoice(
  choice: ReturnType<typeof projectOwnerArchitectureChoices>["applications"][number]["choices"][number],
): ResolvedArchitectureChoice {
  const keys = choice.source.path.split(".");
  const editKeys = choice.path.split(".");
  const unit = choice.owner.kind === "business-unit" || choice.owner.kind === "package" && choice.owner.feature !== undefined;
  const source: ArchitectureChoiceOrigin | null = choice.source.declared ? { level: unit ? "unit" : "owner", keys } : null;
  return {
    id: choice.id, kind: choice.kind === "extension" ? "extensions" : "decisions", value: choice.value,
    active: choice.enabled ?? choice.value !== null, blockedBy: [], source, editKeys,
  };
}

/** Resolve one declaration scope for disk-backed inspection or a file-free design. */
export function resolveConfigurationChoices(config: unknown, query: ConfigurationChoiceQuery, mounts: readonly ConfigurationMount[] = []): ConfigurationResolution {
  const model = resolveRepositoryModel(config);
  const { owner, unit } = query;
  const collection = owner.kind === "application" ? "applications" : "packages";
  const entry = model[collection].find(({ id }) => id === owner.id);
  if (!entry) throw new TypeError(`Unknown ${owner.kind} ${JSON.stringify(owner.id)}.`);
  const unitKind = "unitKind" in entry ? entry.unitKind : entry.policy.layout === "feature-layered" ? "feature" : null;
  const unitIds: readonly string[] = "units" in entry ? entry.units.map(({ id }) => id) : Object.keys(entry.policy.features ?? {});
  if (unit && unit.kind !== unitKind) {
    throw new TypeError(unitKind ? `${owner.kind} ${owner.id} uses ${unitKind} declarations. Use --${unitKind}.` : `${owner.kind} ${owner.id} has no declared units in this layout.`);
  }
  if (unit && !unitIds.includes(unit.id)) throw new TypeError(`Unknown ${unit.kind} ${JSON.stringify(unit.id)} in ${owner.kind} ${owner.id}.`);
  const targetOwner: RepositoryOwner = !unit ? entry.owner : "units" in entry
    ? entry.units.find(({ id }) => id === unit.id)!.owner
    : { kind: "package", packageId: entry.id, workspaceId: entry.workspaceId, feature: unit.id };
  const profile = "profile" in entry ? entry.profile.id : "package" as const;
  const envelope = { apiVersion: "monoatlas.configuration-resolution/v1" as const, catalogVersion: model.catalogVersion,
    owner, profile, unit: unit ?? null };
  if (isArchitectureDefaultsConfig(config)) {
    const source = expandArchitectureDefaults(config).provenance![collection][owner.id];
    const rows = (items: readonly ResolvedArchitectureChoice[]) => items.map((choice) => ({
      ...describeConfigurationChoice(choice, mounts), module: choiceModule(profile, choice),
    }));
    const choices = unit ? source.units[unit.id] : source.choices;
    return { ...envelope, architectureVersion: 4 as const, choices: rows(choices),
      obligations: describeObligations(targetOwner, choices, mounts),
      template: !unit && source.template ? { unitKind: source.unitKind!, choices: rows(source.template) } : null };
  }
  const projections = projectOwnerArchitectureChoices({ ...model, config })[collection];
  const projection = projections.find(({ owner: candidate }) =>
    "applicationId" in candidate ? candidate.applicationId === owner.id : "packageId" in candidate && candidate.packageId === owner.id)!;
  const isOwner = (value: RepositoryOwner) => value.kind === (owner.kind === "application" ? "application" : "package") &&
    !(value.kind === "package" && value.feature);
  const legacy = projection.choices.filter(({ kind }) => kind !== "preset");
  const template = profile === "react-client" ? legacy.filter(({ owner, kind, id }) => isOwner(owner) &&
    (kind === "extension" ? catalog.extensions[id] : catalog.decisions[id])?.scope === "feature") : [];
  const selected = unit ? legacy.filter(({ owner: candidate }) => candidate.kind === "business-unit" ? candidate.unitId === unit.id
    : candidate.kind === "package" && candidate.feature === unit.id) : legacy.filter(({ owner }) => isOwner(owner)).filter((choice) => !template.includes(choice));
  const rows = (items: readonly ResolvedArchitectureChoice[]) => items.map((choice) => {
    const row = describeConfigurationChoice(choice, mounts);
    return { ...row, module: choiceModule(profile, row) };
  });
  const choices = selected.map(legacyChoice);
  return { ...envelope, architectureVersion: typeof config === "object" && config !== null && "architectureVersion" in config && typeof config.architectureVersion === "number" ? config.architectureVersion : null,
    choices: rows(choices), obligations: describeObligations(targetOwner, choices, mounts),
    template: !unit && template.length ? { unitKind: "feature" as const, choices: rows(template.map(legacyChoice)) } : null };
}
