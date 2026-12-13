import { serializeOxlintImportResolver } from "#src/features/analysis/infrastructure/eslint/oxlint-import-resolver.js";

type JsonRecord = Record<string, unknown>;
interface BridgeConfig {
  settings?: JsonRecord;
  plugins?: Record<string, unknown>;
  languageOptions: {
    sourceType?: unknown;
    ecmaVersion?: unknown;
    parserOptions?: unknown;
    globals?: unknown;
  };
}
interface BridgeSettingsResult {
  settings: JsonRecord;
  languageOptions: { sourceType?: unknown; ecmaVersion?: unknown; parserOptions?: unknown; globals?: unknown };
  importResolver: ReturnType<typeof serializeOxlintImportResolver>;
  canBridge: boolean;
}

const isRecord = (value: unknown): value is JsonRecord => value !== null && typeof value === "object" && !Array.isArray(value);

export function isJsonData(value: unknown, ancestors: Set<object> = new Set()): boolean {
  if (value === null || value === undefined || ["string", "boolean"].includes(typeof value)) return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || ancestors.has(value)) return false;
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return false;
  ancestors.add(value);
  const supported = Reflect.ownKeys(value).every((key) => typeof key === "string" &&
    isJsonData(Array.isArray(value) ? value[Number(key)] : (value as JsonRecord)[key], ancestors));
  ancestors.delete(value);
  return supported;
}

/** Project the selected rule contexts into the Oxlint plug-in process. */
export function oxlintBridgeSettings(config: BridgeConfig): BridgeSettingsResult {
  const input = config.settings ?? {};
  const { "import-x/resolver-next": liveResolver, ...settings } = input;
  void liveResolver;
  const importResolver = serializeOxlintImportResolver(input);
  const monoatlasSetting = settings.monoatlas;
  if (isRecord(monoatlasSetting)) {
    const { resolverContext, oxlintImportResolver, ...monoatlas } = monoatlasSetting;
    void resolverContext;
    void oxlintImportResolver;
    settings.monoatlas = monoatlas;
  }
  if (importResolver.supported && importResolver.options) {
    settings.monoatlas = { ...(isRecord(settings.monoatlas) ? settings.monoatlas : {}), oxlintImportResolver: importResolver.options };
  }
  const boundaryPlugin = config.plugins?.["monoatlas-boundaries"];
  const boundaryRules = isRecord(boundaryPlugin) ? boundaryPlugin.rules : undefined;
  const dependencyRule = isRecord(boundaryRules) ? boundaryRules.dependencies : undefined;
  const dependencyMeta = isRecord(dependencyRule) ? dependencyRule.meta : undefined;
  const boundaryMessages = isRecord(dependencyMeta) ? dependencyMeta.messages : undefined;
  if (boundaryMessages) settings.boundaryMessages = boundaryMessages;
  const { sourceType, ecmaVersion, parserOptions, globals } = config.languageOptions;
  const languageOptions = { sourceType, ecmaVersion, parserOptions, globals };
  return { settings, languageOptions, importResolver,
    canBridge: isJsonData(settings) && isJsonData(languageOptions) };
}
