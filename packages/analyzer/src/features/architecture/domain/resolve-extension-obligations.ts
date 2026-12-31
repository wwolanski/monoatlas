import type { ArchitectureChoiceOrigin, ResolvedArchitectureChoice } from "#src/features/architecture/domain/architecture-defaults.types.js";
import { catalog } from "#src/features/architecture/domain/catalog-data.js";
import { extensionObligations } from "#src/features/architecture/domain/extension-obligations.js";
import type { ResolvedExtensionObligation } from "#src/features/architecture/domain/extension-obligations.types.js";
import type { PortableArchitecture } from "#src/features/architecture/domain/portable-architecture.types.js";
import type { RepositoryOwner } from "#src/features/architecture/domain/repository-model.types.js";

type Choice = Pick<ResolvedArchitectureChoice, "id" | "active" | "value" | "source" | "blockedBy">;

function nestedSource(source: ArchitectureChoiceOrigin | null, kind: "extensions" | "decisions", id: string): ArchitectureChoiceOrigin | null {
  return source && { ...source, keys: [...source.keys, kind, id] };
}

function describeExtensions(owner: RepositoryOwner, extensions: readonly Choice[], decisions: readonly Choice[]): ResolvedExtensionObligation[] {
  return extensions.map(({ id, active, blockedBy, value, source }) => {
    const obligation = extensionObligations[id];
    if (!obligation) throw new TypeError(`No obligation classification for architecture extension "${id}".`);
    const module = catalog.extensions[id]?.module ?? id;
    const parameters = Object.fromEntries(decisions
      .filter((choice) => choice.active && catalog.decisions[choice.id]?.module === module)
      .map((choice) => [choice.id, { value: choice.value, source: choice.source }]));
    return { extension: id, module, owner, active, blockedBy, value, source, parameters, obligation };
  });
}

/** Project a concrete owner's effective choices after validation and inheritance. */
export function resolveExtensionObligations(owner: RepositoryOwner, choices: readonly ResolvedArchitectureChoice[]): ResolvedExtensionObligation[] {
  const decisions = choices.filter(({ kind }) => kind === "decisions");
  const extensions = choices.filter(({ kind }) => kind === "extensions");
  const declared = describeExtensions(owner, extensions, decisions);
  const alternative = decisions.find(({ id, active }) => id === "portable" && active);
  if (!alternative || !alternative.value || typeof alternative.value !== "object") return declared;

  const portable = alternative.value as PortableArchitecture;
  const portableChoices = (kind: "extensions" | "decisions"): Choice[] => {
    const values: Readonly<Record<string, unknown>> = portable[kind];
    return Object.entries(values).map(([id, value]) => ({
      id, value, active: value !== false && value !== null, blockedBy: [], source: nestedSource(alternative.source, kind, id),
    }));
  };
  return [...declared, ...describeExtensions(owner, portableChoices("extensions"), portableChoices("decisions"))];
}
