import { beginRuleObservation } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { ruleSettings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import type { Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { moduleRootForPublicApi, packageFacadeForPublicApi } from "#src/features/repository/typescript.js";
import { architectureMessages } from "#src/features/rules/index.js";

const rule: Rule<"wildcardExport"> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow wildcard re-exports from a module root public API.",
    },
    schema: [],
    messages: {
      wildcardExport: architectureMessages.publicApiWildcardExport.message,
    },
  },

  create(context) {
    const filename = context.physicalFilename ?? context.filename;
    const settings = ruleSettings(context);
    const moduleEntry = moduleRootForPublicApi(filename, settings);
    const facade = packageFacadeForPublicApi(filename, context.cwd ?? process.cwd(), settings);
    if (!(facade?.explicitExports ?? moduleEntry)) return {};

    const definition = architectureMessages.publicApiWildcardExport;
    const observation = beginRuleObservation(context, { ruleId: definition.code, executor: definition.executors[0] });
    return {
      "Program:exit"() { observation.complete(); },
      ExportAllDeclaration(node) {
        if (node.exported) return;
        context.report({ node, messageId: "wildcardExport" });
      },
    };
  },
};

export default rule;
