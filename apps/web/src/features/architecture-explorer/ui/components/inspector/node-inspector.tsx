import { explainArchitectureControl, getArchitectureOptions, getArchitecturePolicyInspection, getControlCoverage, getNodeInspection, getRepositoryDesignCoverage, type AnalysisReviewProjection, type RepositoryModelConfig, type RepositoryModelInspection, type ArchitecturePolicyModel, type ArchitectureDecisionRecord, type ArchitectureImportProjection, type ArchitectureFlow, type ArchitectureOptions, type ArchitecturePolicyBinding, type ArchitectureReferenceNode, type DecisionReferenceArchitecture } from "@monoatlas/analyzer/architecture";
import { lintMessageRegistry } from "@monoatlas/analyzer/registry";
import { ArrowRightIcon } from "@radix-ui/react-icons";
import { Tabs } from "@radix-ui/themes";
import { useState, type ReactElement, type ReactNode } from "react";

import { catalog, ROLES } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { ModuleLabel, SemanticMark } from "@web/shared/ui/components/architecture/architecture-visuals.js";

import styles from "@web/features/architecture-explorer/ui/components/inspector/inspector.module.css";
import { LayerMap } from "@web/features/architecture-explorer/ui/components/inspector/layer-map.js";
import { LocationInspector, RuleInspectorPrompt } from "@web/features/architecture-explorer/ui/components/inspector/location-inspector.js";
import { NodeChecks } from "@web/features/architecture-explorer/ui/components/inspector/node-checks.js";
import { NodeDecisions } from "@web/features/architecture-explorer/ui/components/inspector/node-decisions.js";
import { NodeLocationContract, NodeOverviewIntro, NodeStateContract } from "@web/features/architecture-explorer/ui/components/inspector/node-overview.js";
import { Relationships } from "@web/features/architecture-explorer/ui/components/inspector/relationships.js";
import { RepositoryInspectionDetails } from "@web/features/architecture-explorer/ui/components/inspector/repository-inspection-details.js";
import { RepositoryObligations } from "@web/features/architecture-explorer/ui/components/inspector/repository-obligations.js";
import { RepositoryRuleExplanation } from "@web/features/architecture-explorer/ui/components/inspector/repository-rule-explanation.js";
import { RuleExplanation } from "@web/features/architecture-explorer/ui/components/inspector/rule-explanation.js";
import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";

import type { RenderRuleReference } from "@web/shared/ui/rule-reference.types.js";

interface NodeInspectorProps { imports?: ArchitectureImportProjection | null; importing?: boolean; onImports?: () => void; onVisit?: (node: ArchitectureReferenceNode) => void; onSelectPath: (path: string) => void; paths?: ReadonlySet<string>; icon: ReactNode; repositoryConfig?: RepositoryModelConfig; repositoryInspection?: RepositoryModelInspection; analysisProjection?: AnalysisReviewProjection | null; policyModel: ArchitecturePolicyModel; onShowEffect: (effectId: string, owner: string) => void; onConfigureDecision?: (decisionId: string, owner: string) => void; node: ArchitectureReferenceNode; reference: DecisionReferenceArchitecture; featureName: string; activeTab: string; onTabChange: (tab: string) => void; renderRuleReference: RenderRuleReference; decisionRecord?: ArchitectureDecisionRecord[]; policyBindings?: ArchitecturePolicyBinding[]; flows?: ArchitectureFlow[]; }

const emptyDecisions: ArchitectureDecisionRecord[] = [];
const emptyBindings: ArchitecturePolicyBinding[] = [];
const emptyFlows: ArchitectureFlow[] = [];

export function NodeInspector({ imports, importing, onImports, onVisit, onSelectPath, paths, icon, repositoryConfig, repositoryInspection, analysisProjection, node, reference, featureName, activeTab, onTabChange, renderRuleReference, decisionRecord = emptyDecisions, policyBindings = emptyBindings, flows = emptyFlows, policyModel, onShowEffect, onConfigureDecision }: NodeInspectorProps): ReactElement {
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
  return <LocationInspector title={node.path.split("/").at(-1) === node.role ? role?.label ?? node.role : node.path.split("/").at(-1) ?? node.path} path={node.path} layer={node.role}
    icon={icon}
    subtitle={node.kind === "directory" ? "Folder" : "File"}
    checkCount={coverage.rules.length} activeTab={activeTab} onTabChange={onTabChange}>
      <Tabs.Content value="overview" className={cx("node-tab-content")}>
        <NodeOverviewIntro node={node} onConfigureDecision={onConfigureDecision} />
        {onVisit && <LayerMap node={node} nodes={reference.nodes.filter((item) => !paths || paths.has(item.path))} onVisit={onVisit} />}
        {ruleIds.length > 0 && <section className={styles.featured}>
          <header className={styles.heading}><h3>Related rules</h3><button type="button" className={styles.link} onClick={() => onTabChange("checks")}>View all <ArrowRightIcon /></button></header>
          {[...ruleIds].sort().slice(0, 3).map((id) => <div key={id}>{renderRuleReference(id)}</div>)}
        </section>}
        {node.kind === "directory" && node.responsibility && <section aria-label="Folder responsibility"><h3 className={cx("inspector-subheading")}>Responsibility</h3><p className={cx("node-description")}>{node.responsibility}</p></section>}
        <details className={cx("inspector-disclosure")}><summary>What belongs here</summary><p className={cx("node-description")}>{node.description}</p>
          {catalog.modules[moduleId] && <div className={cx("node-module-label")}><SemanticMark identity={catalog.modules[moduleId].identity} /><span>Responsibility: {catalog.modules[moduleId].label}</span></div>}
        </details>
        {statePolicy && <NodeStateContract statePolicy={statePolicy} moduleId={moduleId} />}
        {repositoryInspection?.path === node.path && <RepositoryObligations applications={repositoryInspection.ruleApplications} treeRole={repositoryInspection.role} report={analysisProjection ?? null} onSelectPath={onSelectPath} />}
        <NodeLocationContract node={node} />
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
