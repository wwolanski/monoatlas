import { explainArchitectureControl, getArchitectureOptions, getChoiceGuide, getChoiceOptionGuide, getArchitecturePolicyInspection, getControlCoverage, getNodeInspection, getRepositoryDesignCoverage, type AnalysisReviewProjection, type RepositoryModelConfig, type RepositoryModelInspection, type ArchitecturePolicyModel, type ArchitectureDecisionRecord, type ArchitectureImportProjection, type ArchitectureFlow, type ArchitectureOptions, type ArchitecturePolicyBinding, type ArchitectureReferenceNode, type DecisionReferenceArchitecture } from "@monoatlas/analyzer/architecture";
import { lintMessageRegistry } from "@monoatlas/analyzer/registry";
import { ArrowRightIcon } from "@radix-ui/react-icons";
import { Tabs } from "@radix-ui/themes";
import { useState, type ReactElement, type ReactNode } from "react";

import { catalog, ROLES } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { ModuleLabel, SemanticMark } from "@web/shared/ui/components/architecture/architecture-visuals.js";
import { Entity } from "@web/shared/ui/components/entity.js";
import { StatusBadge } from "@web/shared/ui/components/fields.js";

import { BeginnerOverview } from "@web/features/architecture-explorer/ui/components/inspector/beginner-overview.js";
import styles from "@web/features/architecture-explorer/ui/components/inspector/inspector.module.css";
import { LayerMap } from "@web/features/architecture-explorer/ui/components/inspector/layer-map.js";
import { LocationInspector, RuleInspectorPrompt } from "@web/features/architecture-explorer/ui/components/inspector/location-inspector.js";
import { NodeChecks } from "@web/features/architecture-explorer/ui/components/inspector/node-checks.js";
import { NodeDecisions } from "@web/features/architecture-explorer/ui/components/inspector/node-decisions.js";
import { Relationships } from "@web/features/architecture-explorer/ui/components/inspector/relationships.js";
import { RepositoryInspectionDetails } from "@web/features/architecture-explorer/ui/components/inspector/repository-inspection-details.js";
import { RepositoryObligations } from "@web/features/architecture-explorer/ui/components/inspector/repository-obligations.js";
import { RepositoryRuleExplanation } from "@web/features/architecture-explorer/ui/components/inspector/repository-rule-explanation.js";
import { RuleExplanation } from "@web/features/architecture-explorer/ui/components/inspector/rule-explanation.js";
import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";

import type { RenderRuleReference } from "@web/shared/ui/rule-reference.types.js";

interface NodeInspectorProps { imports?: ArchitectureImportProjection | null; importing?: boolean; onImports?: () => void; onVisit?: (node: ArchitectureReferenceNode) => void; onSelectPath: (path: string) => void; paths?: ReadonlySet<string>; icon: ReactNode; repositoryConfig?: RepositoryModelConfig; repositoryInspection?: RepositoryModelInspection; analysisProjection?: AnalysisReviewProjection | null; policyModel: ArchitecturePolicyModel; onShowEffect: (effectId: string, owner: string) => void; onConfigureDecision?: (decisionId: string, owner: string) => void; node: ArchitectureReferenceNode; reference: DecisionReferenceArchitecture; featureName: string; activeTab: string; onTabChange: (tab: string) => void; renderRuleReference: RenderRuleReference; decisionRecord?: ArchitectureDecisionRecord[]; policyBindings?: ArchitecturePolicyBinding[]; flows?: ArchitectureFlow[]; }

function stateDecisionLabel(moduleId: string, decisionKey: "engineDecision" | "bindingDecision" | "accessDecision" | "subscriptionDecision", value: string | undefined): string | undefined {
  const decisionId = catalog.modules[moduleId]?.state?.[decisionKey];
  if (!decisionId || value === undefined) return undefined;
  return catalog.decisions[decisionId]?.options[value]?.label ?? value;
}

function stateResponsibilityLabel(value: string): string {
  const labels: Record<string, string> = { store: "Shared state", runtime: "Runtime", selector: "Selectors", action: "Actions", binding: "UI binding", workflow: "Workflow" };
  return labels[value] ?? value;
}

export function NodeInspector({ imports, importing, onImports, onVisit, onSelectPath, paths, icon, repositoryConfig, repositoryInspection, analysisProjection, node, reference, featureName, activeTab, onTabChange, renderRuleReference, decisionRecord = [], policyBindings = [], flows = [], policyModel, onShowEffect, onConfigureDecision }: NodeInspectorProps): ReactElement {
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
  const declaredHere = (ruleId: string): boolean => repositoryInspection?.path === node.path &&
    (repositoryInspection.node?.rules.includes(ruleId) || repositoryInspection.ruleApplications.some((entry) => entry.ruleId === ruleId) ||
      node.rules.includes(ruleId));
  const presence = node.presence ?? (node.required ? "required" : "optional");
  const example = node.exampleSet ? catalog.examples[node.exampleSet] : undefined;
  const presenceLabel = node.contentKind === "base" ? "Required base file" : node.contentKind === "starter" ? "Optional neutral starter file" : node.contentKind === "example" ? (example ? `Optional example from ${example.label}` : "Optional example file") : presence === "illustrative" ? "Example only" : node.template ? "Reference only" : node.requirement === "application-entrypoint" ? "Application entry required" : node.requirement === "feature-entrypoint" ? "Public entry required" : presence === "required" ? "Required location" : "Optional location";
  const presenceDescription = node.contentKind === "base" ? node.requirement === "application-entrypoint" ? "The application must provide one of its configured entrypoints. This path is the default for a new seed." : node.requirement === "feature-entrypoint" ? "Provide one of the configured BOUNDARY-007 public entrypoints. This path is the default for a new seed." : "Required by the active architecture contract." : node.contentKind === "starter" ? "Optional neutral starter content. Excluding it from seed output does not remove architecture boundaries or rules." : node.contentKind === "example" ? `Optional worked example${example ? ` from ${example.label}` : ""}. It is included only when selected in Seed settings.` : presence === "illustrative" ? "An example to help you plan. You do not need to create this file or folder." : node.template ? "A reference for how this area can be organized, not required starter code." : node.requirement === "application-entrypoint" ? "Provide one of the configured application entrypoints. This path is the default for a new seed." : node.requirement === "feature-entrypoint" ? "Provide one of the configured BOUNDARY-007 public entrypoints. This path is the default for a new seed." : presence === "required" ? "Keep this location when its parent directory exists under the selected architecture choices." : "Create this location when your feature needs this responsibility.";
  const origins = node.provenance?.filter((origin) => origin.kind === "extension" || origin.kind === "decision") ?? [];
  const guide = origins.map((origin) => origin.kind === "decision" ? getChoiceOptionGuide(origin.id, origin.value) : getChoiceGuide(origin.id)).find(Boolean);
  return <LocationInspector title={node.path.split("/").at(-1) === node.role ? role?.label ?? node.role : node.path.split("/").at(-1) ?? node.path} path={node.path} layer={node.role}
    icon={icon}
    subtitle={node.kind === "directory" ? "Folder" : "File"}
    checkCount={coverage.rules.length} activeTab={activeTab} onTabChange={onTabChange}>
      <Tabs.Content value="overview" className={cx("node-tab-content")}>
        <BeginnerOverview role={node.role} kind={node.kind} description={node.description} example={guide} />
        {origins.length > 0 && <section className={styles.origins}>
          <h3>Why it’s here</h3>
          {origins.map((origin) => {
            const extension = origin.kind === "extension";
            const label = extension ? catalog.extensions[origin.id].label : catalog.decisions[origin.id].label;
            const source = extension ? "Extension enabled" : catalog.decisions[origin.id].options[origin.value]?.label;
            return <button key={origin.kind + origin.id} disabled={!onConfigureDecision}
              onClick={() => onConfigureDecision?.(origin.id, origin.owner)}>
              <Entity kind={extension ? origin.id : "decision"} />
              <span>{label}<small>{source}</small></span><ArrowRightIcon />
            </button>;
          })}
        </section>}
        {onVisit && <LayerMap node={node} nodes={reference.nodes.filter((item) => !paths || paths.has(item.path))} onVisit={onVisit} />}
        {ruleIds.length > 0 && <section className={styles.featured}>
          <header className={styles.heading}><h3>Related rules</h3><button className={styles.link} onClick={() => onTabChange("checks")}>View all <ArrowRightIcon /></button></header>
          {[...ruleIds].sort().slice(0, 3).map((id) => <div key={id}>{renderRuleReference(id)}</div>)}
        </section>}
        {node.kind === "directory" && node.responsibility && <section aria-label="Folder responsibility"><h3 className={cx("inspector-subheading")}>Responsibility</h3><p className={cx("node-description")}>{node.responsibility}</p></section>}
        <details className={cx("inspector-disclosure")}><summary>What belongs here</summary><p className={cx("node-description")}>{node.description}</p>
          {catalog.modules[moduleId] && <div className={cx("node-module-label")}><SemanticMark identity={catalog.modules[moduleId].identity} /><span>Responsibility: {catalog.modules[moduleId].label}</span></div>}
        </details>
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
        {repositoryInspection?.path === node.path && <RepositoryObligations applications={repositoryInspection.ruleApplications} treeRole={repositoryInspection.role} report={analysisProjection ?? null} onSelectPath={onSelectPath} />}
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
        if (declaredHere(ruleId)) return null;
        const explanation = explainArchitectureControl(policyModel, { path: node.path, kind: node.kind, ruleId, coverage });
        return explanation.status === "available" && explanation.effects.length ? null : "This summary includes related locations. Open the rule guide to see its scope.";
      }} onInspectRule={(ruleId) => { setInspectedRuleId(ruleId); onTabChange("rule"); }} coverage={coverage} renderRuleReference={renderRuleReference} /></Tabs.Content>
      <Tabs.Content value="decisions">
        <Relationships imports={imports} importing={importing} onImports={onImports} nodes={reference.nodes.filter((item) => !paths || paths.has(item.path))} renderRuleReference={renderRuleReference} visit={onVisit} />
        <NodeDecisions configure={onConfigureDecision} decisions={inspection.decisions} origins={node.provenance ?? []} options={architectureOptions} reference={reference} presets={inspection.presets} /></Tabs.Content>
      <Tabs.Content value="rule">{inspectedRule && repositoryInspection && (hasSystemApplication(inspectedRule.ruleId) ||
        (declaredHere(inspectedRule.ruleId) && (ruleExplanation?.status !== "available" || !ruleExplanation.effects.length)))
        ? <RepositoryRuleExplanation inspection={repositoryInspection} rule={inspectedRule} renderRuleReference={renderRuleReference} />
        : inspectedRule && ruleExplanation?.status === "available" ? <RuleExplanation rule={inspectedRule} explanation={ruleExplanation} renderRuleReference={renderRuleReference} onShowEffect={onShowEffect} onConfigureDecision={onConfigureDecision} /> : <RuleInspectorPrompt onBrowse={() => onTabChange("checks")} />}</Tabs.Content>
  </LocationInspector>;
}
