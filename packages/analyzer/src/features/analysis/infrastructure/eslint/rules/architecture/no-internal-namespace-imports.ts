import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import { beginRuleObservation } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { internalImportMatcher } from "#src/features/analysis/infrastructure/eslint/rules/architecture/internal-import-owner.js";
import type { Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { staticModuleSpecifier } from "#src/features/repository/typescript.js";
import { architectureMessages } from "#src/features/rules/index.js";

const rule: Rule<"internalNamespaceImport"> = {
  meta: {
    type: "problem",
    docs: { description: architectureMessages.internalNamespaceImport.summary },
    schema: [],
    messages: { internalNamespaceImport: architectureMessages.internalNamespaceImport.message },
  },

  create(context) {
    const isInternal = internalImportMatcher(context);
    if (!isInternal) return {};
    const definition = architectureMessages.internalNamespaceImport;
    const observation = beginRuleObservation(context, { ruleId: definition.code, executor: definition.executors[0] });

    return {
      "Program:exit"() { observation.complete(); },
      ImportDeclaration(node) {
        const namespaces = node.specifiers.filter((specifier) => specifier.type === AST_NODE_TYPES.ImportNamespaceSpecifier);
        if (!namespaces.length) return;
        const source = staticModuleSpecifier(node.source);
        if (source === null) return;
        if (!isInternal(source)) return;
        for (const specifier of namespaces) {
          context.report({ node: specifier, messageId: "internalNamespaceImport", data: {
            source,
            localName: specifier.local.name,
          } });
        }
      },
    };
  },
};

export default rule;
