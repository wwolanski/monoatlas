/** Check array shape without widening readonly element types during validation. */
export function isArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}
