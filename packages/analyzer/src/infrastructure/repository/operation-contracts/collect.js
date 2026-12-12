import { collect as data } from "#src/infrastructure/repository/operation-contracts/data.js";
import { collect as graph } from "#src/infrastructure/repository/operation-contracts/graph.js";
import { collect as pilot } from "#src/infrastructure/repository/operation-contracts/pilot.js";
import { collect as protocol } from "#src/infrastructure/repository/operation-contracts/protocol.js";
import { collect as roles } from "#src/infrastructure/repository/operation-contracts/roles.js";
import { createSourceContexts } from "#src/infrastructure/repository/operation-contracts/source-context.js";
import { collectYamlAnchors } from "#src/infrastructure/repository/operation-contracts/yaml.js";

const collectors = { data, graph, pilot, protocol, roles };

export function createOperationCollector({ root, config, projects, inventory, entries }) {
  const sourceFor = createSourceContexts({ root, config, projects, inventory, entries });
  return ({ group, ruleId, entry, location }) => {
    if (group === "yaml") {
      const text = config.configurationSources.get(entry.file);
      return { facts: text.includes("&") ? collectYamlAnchors(text) : [] };
    }
    const context = sourceFor(entry, location);
    if (context.unknown) return context;
    return { facts: collectors[group](ruleId, entry, context) };
  };
}
