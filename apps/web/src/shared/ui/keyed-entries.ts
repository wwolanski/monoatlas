/**
 * Read-only reports and text fragments can repeat the same value. Count only
 * equal identities so inserting a different entry preserves the other keys.
 * Editable rows carry their own persistent IDs instead.
 */
export function keyedEntries<T>(items: readonly T[], identify: (item: T) => string = (item) => JSON.stringify(item)): { item: T; key: string }[] {
  const counts = new Map<string, number>();
  return items.map((item) => {
    const identity = identify(item);
    const occurrence = counts.get(identity) ?? 0;
    counts.set(identity, occurrence + 1);
    return { item, key: JSON.stringify([identity, occurrence]) };
  });
}
