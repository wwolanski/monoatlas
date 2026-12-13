import { catalog } from "#src/features/architecture/domain/catalog-data.js";
import { createPortableArchitecture, portableArchitectureIssue, portableExtensions, type PortableArchitecture } from "#src/features/architecture/domain/portable-architecture.js";

type PortableExtension = typeof portableExtensions[number];
type PortableProfile = "package" | "node-server";

export interface PortableArchitectureOption<T extends string | boolean> {
  readonly value: T;
  readonly available: boolean;
  readonly reasons: readonly { readonly code: "invalid-portable-architecture"; readonly message: string }[];
}

export interface PortableArchitectureOptions {
  readonly apiVersion: "monoatlas.portable-architecture-options/v1";
  readonly profile: PortableProfile;
  readonly layout: string;
  readonly current: PortableArchitecture | null;
  readonly issue: string | null;
  readonly extensions: readonly {
    readonly id: PortableExtension;
    readonly label: string;
    readonly description: string;
    readonly current: boolean;
    readonly options: readonly PortableArchitectureOption<boolean>[];
  }[];
  readonly decisions: readonly {
    readonly id: string;
    readonly label: string;
    readonly description: string;
    readonly module: string;
    readonly current: string;
    readonly options: readonly (PortableArchitectureOption<string> & { readonly label: string; readonly description: string })[];
  }[];
  readonly sourceRoots: { readonly required: boolean; readonly current: readonly string[]; readonly reason: string | null };
}

const extensionPresentation: Record<PortableExtension, { label: string; description: string }> = {
  ui: { label: "UI architecture", description: "Enable UI layer choices and UI-specific structure for this source owner." },
  react: { label: "React bindings", description: "Allow choices that depend on React hooks and runtime bindings." },
  "client-state": { label: "Client state", description: catalog.extensions["client-state"].description },
  "server-cache": { label: "Server cache", description: catalog.extensions["server-cache"].description },
  "ui-state": { label: "UI state", description: catalog.extensions["ui-state"].description },
  "workflow-state": { label: "Workflow state", description: catalog.extensions["workflow-state"].description },
  "backend-integration": { label: "Backend integration", description: catalog.extensions["backend-integration"].description },
};

/** Describe owner-local portable choices and the reason a proposed value is unavailable. */
export function getPortableArchitectureOptions(
  current: PortableArchitecture | null,
  profile: PortableProfile,
  layout: string,
): PortableArchitectureOptions {
  const baseline = current ?? createPortableArchitecture({});
  const issue = current ? portableArchitectureIssue(current, profile, layout) : null;
  const extensions = portableExtensions.map((id) => ({
    id,
    ...extensionPresentation[id],
    current: baseline.extensions[id],
    options: ([false, true] as const).map((value) => {
      const selected = { ...baseline.extensions, [id]: value };
      const next = createPortableArchitecture(selected, baseline.decisions, baseline.sourceRoots);
      const reason = portableArchitectureIssue(next, profile, layout);
      return { value, available: reason === null, reasons: reason ? [{ code: "invalid-portable-architecture" as const, message: reason }] : [] };
    }),
  }));
  const proposed = createPortableArchitecture(baseline.extensions, baseline.decisions, baseline.sourceRoots);
  const decisions = Object.entries(catalog.decisions)
    .filter(([id]) => Object.hasOwn(proposed.decisions, id))
    .map(([id, definition]) => ({
      id,
      label: definition.label,
      description: definition.description,
      module: definition.module,
      current: baseline.decisions[id] ?? definition.default,
      options: Object.entries(definition.options).map(([value, option]) => {
        const proposed = { ...baseline.decisions, [id]: value };
        const next = createPortableArchitecture(baseline.extensions, proposed, baseline.sourceRoots);
        const reason = portableArchitectureIssue(next, profile, layout);
        return { value, label: option.label, description: option.description, available: reason === null,
          reasons: reason ? [{ code: "invalid-portable-architecture" as const, message: reason }] : [] };
      }),
    }));
  const rootReason = layout === "flat" || layout === "auto"
    ? "Declare the package-relative source directories where the selected libraries are used."
    : "Layered modules already have declared source roots; sourceRoots must be empty.";
  return {
    apiVersion: "monoatlas.portable-architecture-options/v1", profile, layout, current, issue,
    extensions, decisions,
    sourceRoots: { required: layout === "flat" || layout === "auto", current: baseline.sourceRoots,
      reason: issue && (layout === "flat" || layout === "auto") ? rootReason : null },
  };
}
