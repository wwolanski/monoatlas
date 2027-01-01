import { getDeclaredPortAdapterRelations } from "@monoatlas/analyzer/architecture";

import { keyedEntries } from "@web/shared/ui/keyed-entries.js";


import type { DecisionReferenceArchitecture, SeedSelection } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

export function PortsAndAdaptersDeclarations({ reference, examples, owner }: {
  reference: DecisionReferenceArchitecture;
  examples: SeedSelection["examples"];
  owner: string;
}): ReactElement | null {
  const graph = getDeclaredPortAdapterRelations(reference, { examples: examples.filter((example) => example.owner === owner) });
  if (!graph.relations.length) return null;
  const symbols = new Map(graph.symbols.map((symbol) => [symbol.id, symbol]));
  return <section aria-label="Declared ports and adapters example relationships" data-testid="ports-adapters-declarations">
    <h5>Declared example relationships · not run</h5>
    <p>These relations come from the selected seed example. No repository source was scanned.</p>
    <ul>{keyedEntries(graph.relations).map(({ item: relation, key }) => {
      const source = symbols.get(relation.source);
      const target = symbols.get(relation.target);
      return <li key={key}>
        <code>{relation.kind}</code>: <code>{source?.name ?? relation.source}</code> → <code>{target?.name ?? relation.target}</code>
      </li>;
    })}</ul>
  </section>;
}
