import { createContext } from "react";

import type { SeedDesignState } from "@explorer/features/seed-design/application/state/store/seed-design-store.types.js";

import type { StoreApi } from "zustand/vanilla";

// Consumers get subscriptions and named actions, without a raw setState capability.
export const SeedDesignContext = createContext<Pick<StoreApi<SeedDesignState>, "getState" | "getInitialState" | "subscribe"> | null>(null);
