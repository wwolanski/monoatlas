import { parse } from "yaml";

import { validateRepositoryModelConfig } from "@monoatlas/analyzer/architecture";

import type { AuthoredRepositoryConfig } from "@monoatlas/analyzer/architecture";

type MutableDeep<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends readonly (infer Item)[]
    ? MutableDeep<Item>[]
    : T extends object
      ? { -readonly [Key in keyof T]: MutableDeep<T[Key]> }
      : T;

/** Parse and validate a repository config before exposing a mutable test fixture. */
export function readMutableRepositoryConfig<T extends object = MutableDeep<AuthoredRepositoryConfig>>(source: string): T {
  const parsed: unknown = parse(source);
  const issues = validateRepositoryModelConfig(parsed);
  if (issues.length) throw new TypeError(`Invalid repository fixture: ${issues[0].field}: ${issues[0].message}`);
  return structuredClone(parsed) as T;
}
