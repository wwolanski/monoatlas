import type { defineRepoExtension } from "@monoatlas/analyzer/extension";

type Extension = ReturnType<typeof defineRepoExtension>;
export const architectureRegistry: Extension["registry"][string];
export const architectureChecks: Extension["checks"];
