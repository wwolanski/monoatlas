import type { ExportResolution, ImportedName } from "#src/features/repository/infrastructure/observation/port-adapter/modules.types.js";

import type ts from "typescript";

export interface Slot { portId: string; member?: string }
export interface Field extends Slot { name: string; optional: boolean }
export type Value = ts.Expression | null | undefined;
export type Origin = (ExportResolution | { status: "shadowed" | "type-only"; reason?: never }) &
  { imported?: ImportedName; targetFile?: string };
