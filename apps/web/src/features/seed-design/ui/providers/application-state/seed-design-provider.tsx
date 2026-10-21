import { useState, type ReactElement, type ReactNode } from "react";

import { createSeedDesignStore } from "@web/features/seed-design/application/state/store/seed-design-store.js";
import { SeedDesignContext } from "@web/features/seed-design/ui/providers/application-state/seed-design-context.js";

export function SeedDesignProvider({ children }: { children: ReactNode }): ReactElement {
  const [store] = useState(createSeedDesignStore);
  return <SeedDesignContext value={store}>{children}</SeedDesignContext>;
}
