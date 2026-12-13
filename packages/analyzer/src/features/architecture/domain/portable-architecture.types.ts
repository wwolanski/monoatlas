import type { ReferenceArchitecture } from "#src/features/architecture/domain/model.types.js";
import type { portableExtensions as extensions } from "#src/features/architecture/domain/portable-architecture.js";

export type Extension = typeof extensions[number];

export interface PortableArchitecture {
  readonly extensions: Readonly<Record<Extension, boolean>>;
  readonly decisions: Readonly<Record<string, string>>;
  /** Package-relative source directories for library checks without a layer model. */
  readonly sourceRoots: readonly string[];
  /** Explicit static asset tree relative to this layered owner. */
  readonly assets?: string;
}

export interface PortableScope {
  readonly name: string;
  readonly root: string;
  readonly layers: Readonly<Record<string, string>>;
  readonly portable: PortableArchitecture | null;
  readonly reference: ReferenceArchitecture | null;
  /** Explicit package contract exports for stylesheet assets. */
  readonly publicStyles?: readonly string[];
}
