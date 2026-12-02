import { ArrowRightIcon } from "@radix-ui/react-icons";
import { Tabs } from "@radix-ui/themes";
import { explainArchitectureControl, getArchitectureOptions, getArchitecturePolicyInspection, getControlCoverage, getNodeInspection, getRepositoryDesignCoverage, type RepositoryModelConfig, type RepositoryModelInspection, type ArchitecturePolicyModel, type ArchitectureDecisionRecord, type ArchitectureFlow, type ArchitectureOptions, type ArchitecturePolicyBinding, type ArchitectureReferenceNode, type DecisionReferenceArchitecture } from "@repoatlas/analyzer/architecture";
import { lintMessageRegistry } from "@repoatlas/analyzer/registry";
import { useState, type ReactElement } from "react";


import { catalog, ROLES } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { FolderIcon, ModuleLabel, SemanticMark } from "@web/shared/ui/components/architecture/architecture-visuals.js";
import { StatusBadge } from "@web/shared/ui/components/fields.js";

import { LocationInspector, RuleInspectorPrompt } from "@web/features/architecture-explorer/ui/components/inspector/location-inspector.js";
import { NodeChecks } from "@web/features/architecture-explorer/ui/components/inspector/node-checks.js";
import { NodeDecisions } from "@web/features/architecture-explorer/ui/components/inspector/node-decisions.js";
import { RepositoryInspectionDetails } from "@web/features/architecture-explorer/ui/components/inspector/repository-inspection-details.js";
import { RepositoryRuleExplanation } from "@web/features/architecture-explorer/ui/components/inspector/repository-rule-explanation.js";
import { RuleExplanation } from "@web/features/architecture-explorer/ui/components/inspector/rule-explanation.js";
import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";

import type { RenderRuleReference } from "@web/shared/ui/rule-reference.types.js";

interface NodeInspectorProps { repositoryConfig?: RepositoryModelConfig; repositoryInspection?: RepositoryModelInspection; policyModel: ArchitecturePolicyModel; onShowEffect: (effectId: string, owner: string) => void; onConfigureDecision?: (decisionId: string, owner: string) => void; node: ArchitectureReferenceNode; reference: DecisionReferenceArchitecture; featureName: string; activeTab: string; onTabChange: (tab: string) => void; renderRuleReference: RenderRuleReference; decisionRecord?: ArchitectureDecisionRecord[]; policyBindings?: ArchitecturePolicyBinding[]; flows?: ArchitectureFlow[]; }

function stateDecisionLabel(moduleId: string, decisionKey: "engineDecision" | "bindingDecision" | "accessDecision" | "subscriptionDecision", value: string | undefined): string | undefined {
  const decisionId = catalog.modules[moduleId]?.state?.[decisionKey];
  if (!decisionId || value === undefined) return undefined;
  return catalog.decisions[decisionId]?.options[value]?.label ?? value;
}

function stateResponsibilityLabel(value: string): string {
  const labels: Record<string, string> = { store: "Shared state", runtime: "Runtime", selector: "Selectors", action: "Actions", binding: "UI binding", workflow: "Workflow" };
  return labels[value] ?? value;
}

export function NodeInspector({ repositoryConfig, repositoryInspection, node, reference, featureName, activeTab, onTabChange, renderRuleReference, decisionRecord = [], policyBindings = [], flows = [], policyModel, onShowEffect, onConfigureDecision }: NodeInspectorProps): ReactElement {
  const [inspectedRuleId, setInspectedRuleId] = useState<string | null>(null);
  const role = ROLES[node.role];
  const moduleId = node.module ?? node.role;
  const statePolicy = node.statePolicy;
  const normalizedFeatureName = reference.nodes.find((candidate) => candidate.role === "feature")?.path.split("/").at(-1) ?? featureName.trim();
  const inspection = getNodeInspection(node, decisionRecord, policyBindings, flows, reference.presetRecord);
  const featureRoot = reference.nodes.find((candidate) => candidate.role === "feature" && candidate.path.split("/").at(-1) === normalizedFeatureName);
  const inSelectedFeature = node.role === "feature" && node.path === featureRoot?.path || Boolean(featureRoot && node.path.startsWith(`${featureRoot.path}/`));
  const architectureOptions: ArchitectureOptions = getArchitectureOptions(reference, node, { ...(inSelectedFeature ? { featureName: normalizedFeatureName } : {}) });
  type RuleDefinition = NonNullable<NonNullable<Parameters<typeof getControlCoverage>[0]>["definitions"]>[number];
  const registry: Record<string, Record<string, RuleDefinition>> = lintMessageRegistry;
  const policyInspection = getArchitecturePolicyInspection(policyModel, { path: node.path, kind: node.kind });
  const ruleIds = [...new Set([...inspection.rules, ...policyInspection.controls.map((control) => control.ruleId)])];
  const coverage = repositoryConfig && repositoryInspection?.path === node.path
    ? getRepositoryDesignCoverage(repositoryConfig, repositoryInspection, ruleIds, inspection.reviews)
    : getControlCoverage({ rules: ruleIds, reviews: inspection.reviews, path: node.path,
    definitions: Object.values(registry).flatMap((category) => Object.values(category)), controls: null, execution: null });
  const inspectedRule = coverage.rules.find((rule) => rule.ruleId === inspectedRuleId);
  const ruleExplanation = inspectedRule ? explainArchitectureControl(policyModel, { path: node.path, kind: node.kind, ruleId: inspectedRule.ruleId, coverage }) : null;
  const hasSystemApplication = (ruleId: string): boolean => repositoryInspection?.path === node.path &&
    repositoryInspection.ruleApplications.some((entry) => entry.ruleId === ruleId && entry.target.module === "system");
  const presence = node.presence ?? (node.required ? "required" : "optional");
  const example = node.exampleSet ? catalog.examples[node.exampleSet] : undefined;
  const presenceLabel = node.contentKind === "base" ? "Required base file" : node.contentKind === "starter" ? "Optional neutral starter file" : node.contentKind === "example" ? (example ? `Optional example from ${example.label}` : "Optional example file") : presence === "illustrative" ? "Example only" : node.template ? "Reference only" : node.requirement === "application-entrypoint" ? "Application entry required" : node.requirement === "feature-entrypoint" ? "Public entry required" : presence === "required" ? "Required location" : "Optional location";
  const presenceDescription = node.contentKind === "base" ? node.requirement === "application-entrypoint" ? "The application must provide one of its configured entrypoints. This path is the default for a new seed." : node.requirement === "feature-entrypoint" ? "Provide one of the configured BOUNDARY-007 public entrypoints. This path is the default for a new seed." : "Required by the active architecture contract." : node.contentKind === "starter" ? "Optional neutral starter content. Excluding it from seed output does not remove architecture boundaries or rules." : node.contentKind === "example" ? `Optional worked example${example ? ` from ${example.label}` : ""}. It is included only when selected in Seed settings.` : presence === "illustrative" ? "An example to help you plan. You do not need to create this file or folder." : node.template ? "A reference for how this area can be organized, not required starter code." : node.requirement === "application-entrypoint" ? "Provide one of the configured application entrypoints. This path is the default for a new seed." : node.requirement === "feature-entrypoint" ? "Provide one of the configured BOUNDARY-007 public entrypoints. This path is the default for a new seed." : presence === "required" ? "Keep this location when its parent directory exists under the selected architecture choices." : "Create this location when your feature needs this responsibility.";
  return <LocationInspector title={node.path.split("/").at(-1) ?? node.path} path={node.path} color={role?.color ?? "gray"}
    icon={<FolderIcon role={node.role} file={node.kind === "file"} />}
    subtitle={`${role?.label ?? node.role} · ${node.kind === "directory" ? "Folder" : "File"}`}
    checkCount={coverage.rules.length} activeTab={activeTab} onTabChange={onTabChange}>
      <Tabs.Content value="overview" className={cx("node-tab-content")}>
        {node.kind === "directory" && node.responsibility && <section aria-label="Folder responsibility"><h3 className={cx("inspector-subheading")}>Responsibility</h3><p className={cx("node-description")}>{node.responsibility}</p></section>}
        <section><h3 className={cx("inspector-subheading")}>What belongs here</h3><p className={cx("node-description")}>{node.description}</p>
          {catalog.modules[moduleId] && <div className={cx("node-module-label")}><SemanticMark identity={catalog.modules[moduleId].identity} /><span>Responsibility: {catalog.modules[moduleId].label}</span></div>}
        </section>
        {statePolicy && <section className={cx("node-location-contract")} aria-label="State contract">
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
        </section>}
        <section className={cx("node-location-contract")}><StatusBadge tone={presence === "required" || node.contentKind === "base" ? "info" : "neutral"}>{presenceLabel}</StatusBadge>
          <p>{presenceDescription}</p>
          {node.kind === "directory" && <p>{node.open ? "You can organize files and folders inside it, keeping the same responsibility." : node.allowFiles ? "You can add files here. Subfolders follow the choices shown in the tree." : "Use the child locations shown in the tree to organize its code."}</p>}
        </section>
        {inspection.flows.length > 0 && <details className={cx("inspector-disclosure")}><summary>How this connects <span>{inspection.flows.length}</span></summary>{inspection.flows.map((flow) => <div className={cx("architecture-flow")} data-testid="architecture-flow" key={flow.id}>
          <div className={cx("flow-route")}><ModuleLabel id={flow.from} />{flow.via && <><ArrowRightIcon /><ModuleLabel id={flow.via} /></>}<ArrowRightIcon /><ModuleLabel id={flow.to} /></div><p>{flow.description}</p>
        </div>)}</details>}
        {repositoryConfig && repositoryInspection && <RepositoryInspectionDetails config={repositoryConfig} selection={repositoryInspection} />}
      </Tabs.Content>
      <Tabs.Content value="checks"><NodeChecks explanationFor={(ruleId) => {
        if (hasSystemApplication(ruleId)) return null;
        const explanation = explainArchitectureControl(policyModel, { path: node.path, kind: node.kind, ruleId, coverage });
        return explanation.status === "available" && explanation.effects.length ? null : `Spatial explanation is ${explanation.status}. Open the rule reference for its inputs and recognition limits.`;
      }} onInspectRule={(ruleId) => { setInspectedRuleId(ruleId); onTabChange("rule"); }} coverage={coverage} renderRuleReference={renderRuleReference} /></Tabs.Content>
      <Tabs.Content value="decisions"><NodeDecisions decisions={inspection.decisions} origins={node.provenance ?? []} options={architectureOptions} reference={reference} presets={inspection.presets} /></Tabs.Content>
      <Tabs.Content value="rule">{inspectedRule && repositoryInspection && hasSystemApplication(inspectedRule.ruleId)
        ? <RepositoryRuleExplanation inspection={repositoryInspection} rule={inspectedRule} renderRuleReference={renderRuleReference} />
        : inspectedRule && ruleExplanation?.status === "available" ? <RuleExplanation rule={inspectedRule} explanation={ruleExplanation} renderRuleReference={renderRuleReference} onShowEffect={onShowEffect} onConfigureDecision={onConfigureDecision} /> : <RuleInspectorPrompt onBrowse={() => onTabChange("checks")} />}</Tabs.Content>
  </LocationInspector>;
}
