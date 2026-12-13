import { createServerArchitecture, createServerHttp } from "@monoatlas/analyzer/architecture";

type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> };

/** Tests deliberately mutate generated configuration, including invalid intermediate states. */
export function serverConfig(...args: Parameters<typeof createServerArchitecture>): Mutable<ReturnType<typeof createServerArchitecture>> {
  return createServerArchitecture(...args) as Mutable<ReturnType<typeof createServerArchitecture>>;
}

export function serverHttp(...args: Parameters<typeof createServerHttp>): Mutable<ReturnType<typeof createServerHttp>> {
  return createServerHttp(...args) as Mutable<ReturnType<typeof createServerHttp>>;
}
