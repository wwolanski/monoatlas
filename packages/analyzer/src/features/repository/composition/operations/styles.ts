import fs from "node:fs";

import { parse as parseHtml } from "parse5";
import postcss from "postcss";
import selectorParser from "postcss-selector-parser";
import valueParser from "postcss-value-parser";
import ts from "typescript";

import type { StyleImportResolver } from "#src/features/repository/application/ports/in/types/style-import-port.js";
import { parseStyleIntegrityFactsWith } from "#src/features/repository/application/style-integrity.js";
import type { BoundOperation } from "#src/features/repository/composition/operations/operation.types.js";
import { resolveModuleSpecifier } from "#src/features/repository/composition/operations/typescript.js";
import type { StyleIntegrityParser } from "#src/features/repository/domain/style-integrity-facts.types.js";
import { parseStyleFactsWith, parseStyleHtmlImportsWith, parseStyleScriptImportsWith } from "#src/features/repository/infrastructure/observation/style-facts.js";
import { recognizeStyleIntegrityFactsWith } from "#src/features/repository/infrastructure/observation/style-integrity-facts.js";
import { createResolveStyleImport, observeStyleInventoryWith } from "#src/features/repository/infrastructure/observation/style-inventory.js";

export const parseStyleFacts: BoundOperation<typeof parseStyleFactsWith> = parseStyleFactsWith.bind(undefined, selectorParser);
export const parseStyleHtmlImports: BoundOperation<typeof parseStyleHtmlImportsWith> = parseStyleHtmlImportsWith.bind(undefined, parseHtml);
export const parseStyleScriptImports: BoundOperation<typeof parseStyleScriptImportsWith> = parseStyleScriptImportsWith.bind(undefined, ts);
export const observeStyleInventory: BoundOperation<typeof observeStyleInventoryWith> = observeStyleInventoryWith.bind(undefined, fs);
export const resolveStyleImport: StyleImportResolver = createResolveStyleImport(resolveModuleSpecifier);

export const parseStyleIntegrityFacts: StyleIntegrityParser = parseStyleIntegrityFactsWith.bind(undefined, recognizeStyleIntegrityFactsWith.bind(undefined, { css: postcss, selectors: selectorParser, values: valueParser, compiler: ts, markup: parseHtml }));
