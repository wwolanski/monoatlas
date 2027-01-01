import { createSeedDesignStore } from "@web/features/seed-design/application/state/store/seed-design-store.js";
import { BrowserProjects } from "@web/features/seed-design/composition/browser-projects.js";
import { SeedDesignWorkspace } from "@web/features/seed-design/composition/seed-design-workspace.js";
import type { SeedDesignFeatureProps } from "@web/features/seed-design/composition/seed-design-workspace.types.js";
import type { createBrowserWorkspaceDraftStorage } from "@web/features/seed-design/infrastructure/storage/workspace-draft-storage.js";
import { useWorkspaceDraft } from "@web/features/seed-design/ui/hooks/use-workspace-draft.js";
import { SeedDesignContext } from "@web/features/seed-design/ui/providers/application-state/seed-design-context.js";

import type { ReactElement, ReactNode } from "react";

function ProjectEditor({ id, storage, controls, refresh, ...props }: SeedDesignFeatureProps & {
  id: string;
  storage: ReturnType<typeof createBrowserWorkspaceDraftStorage>;
  controls: (flush: () => void) => ReactNode;
  refresh: () => void;
}): ReactElement {
  const { store, persistence, flush } = useWorkspaceDraft(storage, id, refresh, createSeedDesignStore);
  return <SeedDesignContext value={store}><SeedDesignWorkspace {...props} projectControls={controls(flush)} persistence={persistence} /></SeedDesignContext>;
}

export function SeedDesignFeature(props: SeedDesignFeatureProps): ReactElement {
  return <BrowserProjects renderStart={props.renderStart}>{(id, storage, controls, refresh) =>
    <ProjectEditor key={id} {...props} id={id} storage={storage} controls={controls} refresh={refresh} />}</BrowserProjects>;
}
