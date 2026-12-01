import { serializeOxlintImportResolver } from "#src/infrastructure/eslint/oxlint-import-resolver.js";

export function isJsonData(value, ancestors = new Set()) {
  if (value === null || value === undefined || ["string", "boolean"].includes(typeof value)) return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || ancestors.has(value)) return false;
  if (!Array.isArray(value) && ![null, Object.prototype].includes(Object.getPrototypeOf(value))) return false;
  ancestors.add(value);
  const supported = Reflect.ownKeys(value).every((key) => typeof key === "string" && isJsonData(value[key], ancestors));
  ancestors.delete(value);
  return supported;
}

/** Project the selected rule contexts into the Oxlint plug-in process. */
export function oxlintBridgeSettings(config) {
  const input = config.settings ?? {};
  const { "import-x/resolver-next": liveResolver, ...settings } = input;
  void liveResolver;
  const importResolver = serializeOxlintImportResolver(input);
  if (settings.repoatlas) {
    const { resolverContext, oxlintImportResolver, ...repoatlas } = settings.repoatlas;
    void resolverContext;
    void oxlintImportResolver;
    settings.repoatlas = repoatlas;
  }
  if (importResolver.options) {
    settings.repoatlas = { ...settings.repoatlas, oxlintImportResolver: importResolver.options };
  }
  const boundaryMessages = config.plugins?.["repoatlas-boundaries"]?.rules?.dependencies?.meta?.messages;
  if (boundaryMessages) settings.boundaryMessages = boundaryMessages;
  const { sourceType, ecmaVersion, parserOptions, globals } = config.languageOptions;
  const languageOptions = { sourceType, ecmaVersion, parserOptions, globals };
  return { settings, languageOptions, importResolver,
    canBridge: isJsonData(settings) && isJsonData(languageOptions) };
}
