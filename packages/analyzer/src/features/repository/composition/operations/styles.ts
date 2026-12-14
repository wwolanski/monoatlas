import fs from "node:fs";

import { parse as parseHtml } from "parse5";
import selectorParser from "postcss-selector-parser";
import ts from "typescript";

import type { StyleImportResolver } from "#src/features/repository/application/ports/in/types/style-import-port.js";
import type { BoundOperation } from "#src/features/repository/composition/operations/operation.types.js";
import { resolveModuleSpecifier } from "#src/features/repository/composition/operations/typescript.js";
import { parseStyleFactsWith, parseStyleHtmlImportsWith, parseStyleScriptImportsWith } from "#src/features/repository/infrastructure/observation/style-facts.js";
import { createResolveStyleImport, observeStyleInventoryWith } from "#src/features/repository/infrastructure/observation/style-inventory.js";

export const parseStyleFacts: BoundOperation<typeof parseStyleFactsWith> = parseStyleFactsWith.bind(undefined, selectorParser);
export const parseStyleHtmlImports: BoundOperation<typeof parseStyleHtmlImportsWith> = parseStyleHtmlImportsWith.bind(undefined, parseHtml);
export const parseStyleScriptImports: BoundOperation<typeof parseStyleScriptImportsWith> = parseStyleScriptImportsWith.bind(undefined, ts);
export const observeStyleInventory: BoundOperation<typeof observeStyleInventoryWith> = observeStyleInventoryWith.bind(undefined, fs);
export const resolveStyleImport: StyleImportResolver = createResolveStyleImport(resolveModuleSpecifier);
