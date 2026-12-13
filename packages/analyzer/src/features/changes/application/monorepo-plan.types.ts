import type { PathState, PlanningServices, RepositoryDraft } from "#src/features/changes/application/planning-services.types.js";
import type { ChangeWork } from "#src/features/changes/domain/change-plan.types.js";
import type { resolveRepositoryConfig } from "#src/features/configuration/index.js";

export interface PlanContext extends ChangeWork {
  root: string;
  parsed: RepositoryDraft;
  configuration: ReturnType<PlanningServices["loadConfigurationFiles"]>;
  config: ReturnType<typeof resolveRepositoryConfig>;
  target: RepositoryDraft;
  observed: Map<string, PathState>;
  adapter: PlanningServices;
  block(code: string, path: string | null | undefined, message: string): void;
  task(code: string, path: string | null | undefined, message: string): void;
  observe(path: string): PathState;
  read(path: string): string;
  mkdir(path: string): void;
  create(path: string, contents: string, reason?: string): void;
  update(path: string, contents: string, reason?: string): void;
}
