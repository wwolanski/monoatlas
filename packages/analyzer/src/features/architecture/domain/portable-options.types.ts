import type { portableExtensions } from "#src/features/architecture/domain/architecture-choice-ids.js";
import type { PortableArchitecture } from "#src/features/architecture/domain/portable-architecture.types.js";

export type PortableExtension = typeof portableExtensions[number];

export type PortableProfile = "package" | "node-server";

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
