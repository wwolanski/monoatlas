import os from "node:os";

import { defaultImportFactsCacheDirectoryWith } from "#src/features/repository/infrastructure/observation/file-facts-cache.js";

export const defaultImportFactsCacheDirectory = defaultImportFactsCacheDirectoryWith.bind(undefined, os);
