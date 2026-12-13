import path from "node:path";

import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import { beginRuleObservation } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { ruleSettings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import type { Node, Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { isDesignatedPublicApi } from "#src/features/repository/typescript.js";
import { architectureMessages } from "#src/features/rules/index.js";

import type { TSESTree } from "@typescript-eslint/utils";

function nodeName(node: Node | null) {
  if (node?.type === AST_NODE_TYPES.Identifier) return node.name;
  if (node?.type === AST_NODE_TYPES.Literal) return String(node.value);
  return null;
}

function importedBindings(program: TSESTree.Program) {
  const bindings = new Map<string, string>();

  for (const statement of program.body) {
    if (statement.type !== AST_NODE_TYPES.ImportDeclaration) continue;
    const source = String(statement.source.value);
    for (const specifier of statement.specifiers) {
      bindings.set(specifier.local.name, source);
    }
  }

  return bindings;
}

const rule: Rule<"internalReExport"> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Reserve re-exports for designated feature and package public APIs.",
    },
    schema: [],
    messages: {
      internalReExport: architectureMessages.internalReExport.message,
    },
  },

  create(context) {
    const filename = context.physicalFilename ?? context.filename;
    const cwd = context.cwd ?? process.cwd();
    if (isDesignatedPublicApi(filename, cwd, ruleSettings(context))) {
      return {};
    }

    let bindings = new Map<string, string>();
    const report = (node: Node, symbol: string, source: string) => {
      context.report({
        node,
        messageId: "internalReExport",
        data: {
          forwardingFile: pathForMessage(filename, cwd),
          source,
          symbol,
        },
      });
    };

    const definition = architectureMessages.internalReExport;
    const observation = beginRuleObservation(context, { ruleId: definition.code, executor: definition.executors[0] });
    return {
      "Program:exit"() { observation.complete(); },
      Program(node) {
        bindings = importedBindings(node);
      },

      ExportAllDeclaration(node) {
        const symbol = nodeName(node.exported) ?? "*";
        report(node, symbol, String(node.source.value));
      },

      ExportNamedDeclaration(node) {
        if (node.source) {
          const source = String(node.source.value);
          for (const specifier of node.specifiers) {
            const symbol =
              nodeName(specifier.exported) ?? nodeName(specifier.local) ?? "*";
            report(specifier, symbol, source);
          }
          return;
        }

        for (const specifier of node.specifiers) {
          const localName = nodeName(specifier.local);
          const source = localName ? bindings.get(localName) : undefined;
          if (!localName || !source) continue;
          report(specifier, nodeName(specifier.exported) ?? localName, source);
        }
      },

      ExportDefaultDeclaration(node) {
        if (node.declaration.type !== AST_NODE_TYPES.Identifier) return;
        const source = bindings.get(node.declaration.name);
        if (source) report(node.declaration, "default", source);
      },
    };
  },
};

function pathForMessage(filename: string, cwd: string) {
  const relative = path.relative(cwd, filename).split(path.sep).join("/");
  return relative.startsWith("..") ? filename : relative;
}

export default rule;
