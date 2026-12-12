import runtimeCatalog from "#src/features/architecture/domain/seed-runtime-catalog.json" with { type: "json" };

export const CONSUMER_TYPESCRIPT_PACKAGE = "@typescript/native";
export const CONSUMER_TYPESCRIPT_SPECIFIER = runtimeCatalog["react-vite"].devDependencies[CONSUMER_TYPESCRIPT_PACKAGE];
export const CONSUMER_TYPESCRIPT_VERSION = CONSUMER_TYPESCRIPT_SPECIFIER.slice("npm:typescript@".length);
