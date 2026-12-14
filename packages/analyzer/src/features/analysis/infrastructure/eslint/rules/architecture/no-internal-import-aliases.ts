import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import { beginRuleObservation } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { internalImportMatcher } from "#src/features/analysis/infrastructure/eslint/rules/architecture/internal-import-owner.js";
import type { Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { staticModuleSpecifier } from "#src/features/repository/typescript.js";
import { architectureMessages } from "#src/features/rules/index.js";

import type { TSESTree } from "@typescript-eslint/utils";

function importedName(node: TSESTree.ImportSpecifier["imported"]) {
  return node.type === AST_NODE_TYPES.Identifier ? node.name : String(node.value);
}

// Module export names may be arbitrary strings. An alias is mandatory when
// the exported spelling cannot be a binding in a strict ECMAScript module.
const forbiddenBindings = new Set([
  "arguments", "await", "break", "case", "catch", "class", "const", "continue", "debugger", "default",
  "delete", "do", "else", "enum", "eval", "export", "extends", "false", "finally", "for", "function",
  "if", "implements", "import", "in", "instanceof", "interface", "let", "new", "null", "package",
  "private", "protected", "public", "return", "static", "super", "switch", "this", "throw", "true",
  "try", "typeof", "var", "void", "while", "with", "yield",
]);

function canBindName(name: string): boolean {
  return !forbiddenBindings.has(name) && /^[$_\p{ID_Start}][$\u200C\u200D\p{ID_Continue}]*$/u.test(name);
}

const rule: Rule<"internalImportAlias"> = {
  meta: {
    type: "problem",
    docs: { description: architectureMessages.internalImportAlias.summary },
    schema: [],
    messages: { internalImportAlias: architectureMessages.internalImportAlias.message },
  },

  create(context) {
    const isInternal = internalImportMatcher(context);
    if (!isInternal) return {};
    const definition = architectureMessages.internalImportAlias;
    const observation = beginRuleObservation(context, { ruleId: definition.code, executor: definition.executors[0] });

    return {
      "Program:exit"() { observation.complete(); },
      ImportDeclaration(node) {
        const aliases = node.specifiers.filter((specifier): specifier is TSESTree.ImportSpecifier => specifier.type === AST_NODE_TYPES.ImportSpecifier &&
          importedName(specifier.imported) !== specifier.local.name);
        if (!aliases.length) return;
        const source = staticModuleSpecifier(node.source);
        if (source === null) return;
        if (!isInternal(source)) return;
        for (const specifier of aliases) {
          const symbol = importedName(specifier.imported);
          if (!canBindName(symbol)) continue;
          const localName = specifier.local.name;
          context.report({ node: specifier, messageId: "internalImportAlias", data: { source, symbol, localName } });
        }
      },
    };
  },
};

export default rule;
