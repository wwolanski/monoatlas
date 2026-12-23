/** Optional discovery evidence supplied to repository checks during workspace analysis. */
export interface ExtensionSelection {
  files: readonly string[];
  excluded: readonly (string | object)[];
  summary?: object;
}
