import type { OperationCollectorFactory } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { collectDataFacts } from "#src/features/analysis/infrastructure/operation-contracts/data.js";
import { collectGraphFacts } from "#src/features/analysis/infrastructure/operation-contracts/graph.js";
import { collectPilotFacts } from "#src/features/analysis/infrastructure/operation-contracts/pilot.js";
import { collectProtocolFacts } from "#src/features/analysis/infrastructure/operation-contracts/protocol.js";
import { collectRoleFacts } from "#src/features/analysis/infrastructure/operation-contracts/roles.js";
import { createSourceContexts } from "#src/features/analysis/infrastructure/operation-contracts/source-context.js";
import type { SourceContext } from "#src/features/analysis/infrastructure/operation-contracts/source-context.types.js";
import { collectYamlAnchors } from "#src/features/analysis/infrastructure/operation-contracts/yaml.js";

// Each group receives entries validated against the rule-specific schema before dispatch.
function collector<Entry extends { file: string }>(collect: (ruleId: string, entry: Entry, context: SourceContext) => Record<string, unknown>) {
  return (ruleId: string, entry: { file: string }, context: SourceContext) => collect(ruleId, entry as Entry, context);
}

const collectors = { data: collector(collectDataFacts), graph: collector(collectGraphFacts), pilot: collector(collectPilotFacts),
  protocol: collector(collectProtocolFacts), roles: collector(collectRoleFacts) };

export const createOperationCollector: OperationCollectorFactory = ({ root, config, projects, inventory, entries }) => {
  const sourceFor = createSourceContexts({ root, config, projects, inventory, entries });
  return ({ group, ruleId, entry, location }) => {
    if (group === "yaml") {
      const text = config.configurationSources?.get(entry.file);
      if (typeof text !== "string") return { unknown: `Missing configuration source ${entry.file}.` };
      return { facts: text.includes("&") ? collectYamlAnchors(text) : [] };
    }
    const context = sourceFor(entry, location);
    if ("unknown" in context) return { unknown: context.unknown };
    if (!Object.hasOwn(collectors, group)) throw new TypeError(`Unsupported operation group ${group}.`);
    const collect = collectors[group as keyof typeof collectors];
    return { facts: collect(ruleId, entry, context) };
  };
};
