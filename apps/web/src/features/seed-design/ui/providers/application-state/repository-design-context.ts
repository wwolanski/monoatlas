import { createContext } from "react";

import type { RepositoryDesignState } from "@web/features/seed-design/application/state/store/repository-design-store.types.js";

import type { StoreApi } from "zustand/vanilla";

export const RepositoryDesignContext = createContext<StoreApi<RepositoryDesignState> | null>(null);
