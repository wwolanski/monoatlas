export type MutableFixture<T> = { -readonly [K in keyof T]: MutableFixture<T[K]> };

export function mutableFixture<T>(value: T): MutableFixture<T> {
  return structuredClone(value);
}
