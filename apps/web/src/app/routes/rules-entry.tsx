import { workspaceRoutes } from "@monoatlas/workspace-routes";
import { ArrowLeft } from "lucide-react";

import { mount } from "@web/app/main.js";

import { RuleLibrary } from "@web/features/explorer/index.js";
import { SeedDesignFeature } from "@web/features/seed-design/index.js";

mount("rules", <SeedDesignFeature renderStart={() => <RuleLibrary />}>
  {(workspace) => <RuleLibrary reference={workspace.repositoryReference} nodes={workspace.project.entries}>
    <a href={workspaceRoutes.structure}><ArrowLeft size={15} />Back to project</a>
  </RuleLibrary>}
</SeedDesignFeature>);
