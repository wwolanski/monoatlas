import { getChoiceGuide, getChoiceOptionGuide, type ArchitectureReferenceNode } from "@monoatlas/analyzer/architecture";
import { ArrowRightIcon } from "@radix-ui/react-icons";


import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { Entity } from "@web/shared/ui/components/entity.js";
import { StatusBadge } from "@web/shared/ui/components/fields.js";

import { BeginnerOverview } from "@web/features/architecture-explorer/ui/components/inspector/beginner-overview.js";
import styles from "@web/features/architecture-explorer/ui/components/inspector/inspector.module.css";
import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";

import type { ReactElement } from "react";

function stateDecisionLabel(moduleId: string, decisionKey: "engineDecision" | "bindingDecision" | "accessDecision" | "subscriptionDecision", value: string | undefined): string | undefined {
  const decisionId = catalog.modules[moduleId]?.state?.[decisionKey];
  if (!decisionId || value === undefined) return undefined;
  return catalog.decisions[decisionId]?.options[value]?.label ?? value;
}

function stateResponsibilityLabel(value: string): string {
  const labels: Record<string, string> = { store: "Shared state", runtime: "Runtime", selector: "Selectors", action: "Actions", binding: "UI binding", workflow: "Workflow" };
  return labels[value] ?? value;
}

export function NodeOverviewIntro({ node, onConfigureDecision }: {
  node: ArchitectureReferenceNode;
  onConfigureDecision?: (decisionId: string, owner: string) => void;
}): ReactElement {
  const origins = node.provenance?.filter((origin) => origin.kind === "extension" || origin.kind === "decision") ?? [];
  const guide = origins.map((origin) => origin.kind === "decision" ? getChoiceOptionGuide(origin.id, origin.value) : getChoiceGuide(origin.id)).find(Boolean);
  return <>
  <BeginnerOverview role={node.role} kind={node.kind} description={node.description} example={guide} />
  {origins.length > 0 && <section className={styles.origins}>
    <h3>Why it’s here</h3>
    {origins.map((origin) => {
      const extension = origin.kind === "extension";
      const label = extension ? catalog.extensions[origin.id].label : catalog.decisions[origin.id].label;
      const source = extension ? "Extension enabled" : catalog.decisions[origin.id].options[origin.value]?.label;
      return <button type="button" key={origin.kind + origin.id} disabled={!onConfigureDecision}
        onClick={() => onConfigureDecision?.(origin.id, origin.owner)}>
        <Entity kind={extension ? origin.id : "decision"} />
        <span>{label}<small>{source}</small></span><ArrowRightIcon />
      </button>;
    })}
  </section>}
  </>;
}

export function NodeStateContract({ statePolicy, moduleId }: {
  statePolicy: NonNullable<ArchitectureReferenceNode["statePolicy"]>;
  moduleId: string;
}): ReactElement {
  return <>
  <section className={cx("node-location-contract")} aria-label="State contract">
    <h3 className={cx("inspector-subheading")}>State contract</h3>
    <dl>
      <div><dt>Responsibility</dt><dd>{stateResponsibilityLabel(statePolicy.responsibility)}</dd></div>
      <div><dt>Engine</dt><dd>{stateDecisionLabel(moduleId, "engineDecision", statePolicy.engine) ?? statePolicy.engine}</dd></div>
      <div><dt>Engine status</dt><dd>{statePolicy.status === "runtime" ? "Runtime available" : "Contract only"}</dd></div>
      {statePolicy.binding !== undefined && <div><dt>UI access</dt><dd>{stateDecisionLabel(moduleId, "bindingDecision", statePolicy.binding) ?? statePolicy.binding}</dd></div>}
      {statePolicy.writes !== undefined && <div><dt>State updates</dt><dd>{stateDecisionLabel(moduleId, "accessDecision", statePolicy.writes) ?? statePolicy.writes}</dd></div>}
      {statePolicy.subscriptions !== undefined && <div><dt>Subscriptions</dt><dd>{stateDecisionLabel(moduleId, "subscriptionDecision", statePolicy.subscriptions) ?? statePolicy.subscriptions}</dd></div>}
    </dl>
    <p>{statePolicy.status === "runtime" ? "New seeds include an editable runtime for this engine. Existing code still needs explicit wiring and behavior tests." : "This engine is an API and architecture contract. It does not install a dependency or generate a managed runtime."}</p>
  </section>
  </>;
}

export function NodeLocationContract({ node }: { node: ArchitectureReferenceNode }): ReactElement {
  const presence = node.presence ?? (node.required ? "required" : "optional");
  const example = node.exampleSet ? catalog.examples[node.exampleSet] : undefined;
  const presenceLabel = node.contentKind === "base" ? "Required base file" : node.contentKind === "starter" ? "Optional neutral starter file" : node.contentKind === "example" ? (example ? `Optional example from ${example.label}` : "Optional example file") : presence === "illustrative" ? "Example only" : node.template ? "Reference only" : node.requirement === "application-entrypoint" ? "Application entry required" : node.requirement === "feature-entrypoint" ? "Public entry required" : presence === "required" ? "Required location" : "Optional location";
  const presenceDescription = node.contentKind === "base" ? node.requirement === "application-entrypoint" ? "The application must provide one of its configured entrypoints. This path is the default for a new seed." : node.requirement === "feature-entrypoint" ? "Provide one of the configured BOUNDARY-007 public entrypoints. This path is the default for a new seed." : "Required by the active architecture contract." : node.contentKind === "starter" ? "Optional neutral starter content. Excluding it from seed output does not remove architecture boundaries or rules." : node.contentKind === "example" ? `Optional worked example${example ? ` from ${example.label}` : ""}. It is included only when selected in Seed settings.` : presence === "illustrative" ? "An example to help you plan. You do not need to create this file or folder." : node.template ? "A reference for how this area can be organized, not required starter code." : node.requirement === "application-entrypoint" ? "Provide one of the configured application entrypoints. This path is the default for a new seed." : node.requirement === "feature-entrypoint" ? "Provide one of the configured BOUNDARY-007 public entrypoints. This path is the default for a new seed." : presence === "required" ? "Keep this location when its parent directory exists under the selected architecture choices." : "Create this location when your feature needs this responsibility.";
  return <>
  <section className={cx("node-location-contract")}><StatusBadge tone={presence === "required" || node.contentKind === "base" ? "info" : "neutral"}>{presenceLabel}</StatusBadge>
    <p>{presenceDescription}</p>
    {node.kind === "directory" && <p>{node.open ? "You can organize files and folders inside it, keeping the same responsibility." : node.allowFiles ? "You can add files here. Subfolders follow the choices shown in the tree." : "Use the child locations shown in the tree to organize its code."}</p>}
  </section>
  </>;
}
