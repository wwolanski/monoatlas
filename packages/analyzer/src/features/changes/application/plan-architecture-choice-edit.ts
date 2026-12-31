import { editRepositoryArchitectureChoice, isArchitectureDefaultsConfig, readRepositoryConfiguration } from "#src/features/architecture/index.js";
import { assertChangeFields, createMonorepoPlanContext, finishMonorepoPlan } from "#src/features/changes/application/monorepo-plan.js";
import type { PlanningServices, RepositoryDraft } from "#src/features/changes/application/planning-services.types.js";
import type { ChangePlan, PlanRequest } from "#src/features/changes/domain/change-plan.types.js";

export function planArchitectureChoiceEdit({ root, change }: { root?: string; change: PlanRequest }, operations: PlanningServices): ChangePlan {
  assertChangeFields(change, ["kind", "edit"]);
  const context = createMonorepoPlanContext({ root, change }, operations);
  const authored = context.configuration.authored;
  if (!isArchitectureDefaultsConfig(authored)) throw new TypeError("Architecture choice edits require architectureVersion 4.");
  const edit = change.edit!;
  const { config, ...architectureChoice } = editRepositoryArchitectureChoice(authored, edit);
  context.target = readRepositoryConfiguration(config) as RepositoryDraft;
  const weakens = (before: unknown, after: unknown) => edit.choice === "extensions" && before === true && after === false ||
    edit.choice === "decisions" && (edit.id === "ui-local-state" && before === "components" && after === "components-and-hooks" ||
      ["state-writes", "ui-state-writes", "global-state-writes"].includes(edit.id) && before === "actions" && after === "direct" ||
      edit.id === "ui-model" && before === "directory" && after === "colocated");
  if (architectureChoice.changed.some(({ before, after }) => weakens(before?.value, after?.value))) {
    context.task("review-architecture-policy-change", architectureChoice.editKeys.join("."),
      "Review the affected requirements and recipients. Record the reason for any weakening in the change description; this plan does not establish a code repair.");
  }
  const target = edit.target;
  const scope = "profile" in target ? { kind: "repository", path: "." } : {
    kind: target.owner.kind,
    path: context.config.model[target.owner.kind === "application" ? "applications" : "packages"].find(({ id }) => id === target.owner.id)!.root,
    ...(target.owner.kind === "application" ? { application: target.owner.id } : { packageId: target.owner.id }),
  };
  return finishMonorepoPlan(context, {
    change, scope, summary: { architectureChoice }, targetDeclaration: config,
    observation: { entries: [], imports: [], limitations: [], consumers: [] },
    verification: { commands: ["matlas config layout", "matlas check"] },
  });
}
