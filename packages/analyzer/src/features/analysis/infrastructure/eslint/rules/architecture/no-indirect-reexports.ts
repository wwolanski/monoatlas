import path from "node:path";

import { beginRuleObservation } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { localExportBindings } from "#src/features/analysis/infrastructure/eslint/rules/architecture/local-export-bindings.js";
import { ruleSettings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import type { Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { isDesignatedPublicApi } from "#src/features/repository/typescript.js";
import { architectureMessages } from "#src/features/rules/index.js";

const definition = architectureMessages.indirectReExport;
const rule: Rule<"indirectReExport"> = {
  meta: {
    type: "problem",
    docs: { description: definition.summary },
    schema: [],
    messages: { indirectReExport: definition.message },
  },
  create(context) {
    const filename = context.physicalFilename ?? context.filename;
    const cwd = context.cwd ?? process.cwd();
    if (isDesignatedPublicApi(filename, cwd, ruleSettings(context))) return {};
    const observation = beginRuleObservation(context, { ruleId: definition.code, executor: definition.executors[0] });
    const relative = path.relative(cwd, filename).split(path.sep).join("/");
    const forwardingFile = relative.startsWith("..") ? filename : relative;
    return {
      "Program:exit"(program) {
        for (const { indirect, loc, source, exported } of localExportBindings(context, program)) {
          if (indirect) context.report({ loc, messageId: "indirectReExport", data: { forwardingFile, source, symbol: exported } });
        }
        observation.complete();
      },
    };
  },
};

export default rule;
