import { getRepositoryDesignCoverage, getRoleGuide } from "@monoatlas/analyzer/architecture";
import { Tabs } from "@radix-ui/themes";
import { FileText, Folder, Settings2 } from "lucide-react";
import { useMemo, useState } from "react";

import { workspaceKindLabels } from "@web/shared/ui/architecture/model/workspace-owners.js";
import { packageResponsibilities, workspacePresentation } from "@web/shared/ui/architecture/model/workspace-presentation.js";

import { BeginnerOverview } from "@web/features/architecture-explorer/ui/components/inspector/beginner-overview.js";
import { LocationInspector, RuleInspectorPrompt } from "@web/features/architecture-explorer/ui/components/inspector/location-inspector.js";
import { NodeChecks } from "@web/features/architecture-explorer/ui/components/inspector/node-checks.js";
import { RepositoryDecisions, UnitLocations } from "@web/features/architecture-explorer/ui/components/inspector/repository-decisions.js";
import { RepositoryInspectionDetails } from "@web/features/architecture-explorer/ui/components/inspector/repository-inspection-details.js";
import { RepositoryObligations } from "@web/features/architecture-explorer/ui/components/inspector/repository-obligations.js";
import { RepositoryRuleExplanation } from "@web/features/architecture-explorer/ui/components/inspector/repository-rule-explanation.js";
import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";

import type { AnalysisReviewProjection, RepositoryModelConfig, RepositoryModelInspection, RepositoryModelReference, SeedProjectEntry } from "@monoatlas/analyzer/architecture";
import type { RenderRuleReference } from "@web/shared/ui/rule-reference.types.js";
import type { ReactElement, ReactNode } from "react";

interface RepositoryPathInspectorProps {
  config: RepositoryModelConfig;
  report: AnalysisReviewProjection | null;
  onConfigureChoice?: (id: string, owner: string) => void;
  reference?: RepositoryModelReference;
  selection: RepositoryModelInspection;
  entry?: SeedProjectEntry;
  icon?: ReactNode;
  activeTab: string;
  onTabChange: (tab: string) => void;
  onSelect: (path: string) => void;
  renderRuleReference: RenderRuleReference;
}

function ConfigurationLayout(): ReactElement {
  return <section><h3 className={cx("inspector-subheading")}>Configuration layout</h3>
    <p className={cx("inspector-intro")}>The seed writes shared defaults to <code>.monoatlas/config.yaml</code> and separate files for each application and package.</p>
    <details className={cx("inspector-disclosure layout-example")}><summary>Layout in an existing repository</summary>
      <pre><code>{"# .monoatlas/config.yaml\narchitectureVersion: 4\napplications: !include config/applications.yaml\n\n# .monoatlas/config/applications.yaml\nweb: !include config/applications/web.yaml"}</code></pre>
      <p>Custom checks can live in <code>rules/</code>. Change requests and saved reports accumulate under <code>changes/</code> and <code>reports/</code> as the repository is used.</p>
    </details>
  </section>;
}

export function RepositoryPathInspector({ config, reference, report, onConfigureChoice, selection: inspection, entry, icon, activeTab, onTabChange, onSelect, renderRuleReference }: RepositoryPathInspectorProps): ReactElement {
  const { path } = inspection;
  const [inspectedRuleId, setInspectedRuleId] = useState<string | null>(null);
  const coverage = useMemo(() => getRepositoryDesignCoverage(config, inspection), [config, inspection]);
  const app = reference?.applications.find(({ id }) => id === inspection.applicationId);
  const pkg = inspection.package;
  const ownerKind = inspection.profile?.id ?? (pkg ? "package" : inspection.owner?.kind === "technical" ? "technical" : inspection.workspaceId && inspection.status === "unmanaged" ? "unmanaged" : null);
  const kindLabel = ownerKind ? workspaceKindLabels[ownerKind] : "Repository";
  const technical = inspection.owner?.kind === "technical" ? config.technical?.[inspection.owner.technicalId] : undefined;
  const currentEntry = entry?.path === path ? entry : undefined;
  const metadata = path === ".monoatlas" || path === ".monoatlas/config.yaml";
  const Icon = metadata ? Settings2 : ownerKind ? workspacePresentation[ownerKind].icon : currentEntry?.kind === "file" ? FileText : Folder;
  const guideRole = inspection.guideRole ?? inspection.role ?? (path === "." ? "repository" : null);
  const guide = getRoleGuide(guideRole ?? "other");
  const role = guide.label === "Other" ? inspection.role?.replaceAll("-", " ") : guide.label;
  const owner = inspection.applicationId ?? inspection.packageId ?? (inspection.owner?.kind === "technical" ? inspection.owner.technicalId : inspection.workspaceId);
  const context = [kindLabel, owner, role].filter(Boolean).join(" · ");
  const title = path === "." ? "Repository" : path.split("/").filter(Boolean).at(-1) ?? "Location";
  const selectedRule = coverage.rules.find(({ ruleId }) => ruleId === inspectedRuleId);
  const workspaceId = inspection.workspaceId ?? (inspection.packageId ? config.packages[inspection.packageId]?.workspaceId : undefined);
  const workspaceRoot = workspaceId ? config.workspaces[workspaceId]?.root : undefined;
  const isWorkspace = (app?.root ?? workspaceRoot) === path;
  const scopeDescription = pkg?.contract ? packageResponsibilities[pkg.contract.kind].description : ownerKind ? workspacePresentation[ownerKind].description : undefined;
  const unitNavigation = app && (path === app.root || path === app.paths.units) ? <UnitLocations units={app.units} onSelect={onSelect} /> : null;
  const entryDescription = currentEntry?.reason?.code === "server-seed" ? undefined : currentEntry?.description;
  const description = isWorkspace && scopeDescription ? scopeDescription : technical?.reason ?? inspection.reason ?? entryDescription ??
    (inspection.node && "description" in inspection.node ? inspection.node.description : undefined);
  const beginnerWorkspaceKind = isWorkspace && (ownerKind === "react-client" || ownerKind === "node-server" || ownerKind === "package") ? ownerKind : undefined;
  const locationKind = currentEntry?.kind ?? inspection.node?.kind ?? "directory";
  return <LocationInspector title={title} subtitle={metadata ? "Repository configuration" : context} path={path}
    icon={icon ?? <Icon />} tone={ownerKind ? workspacePresentation[ownerKind].tone : "slate"}
    checkCount={coverage.rules.length} activeTab={activeTab} onTabChange={onTabChange}>
      <Tabs.Content value="overview" className={cx("node-tab-content")}>
        {!metadata && <BeginnerOverview role={guideRole ?? "other"} kind={locationKind}
          description={description} workspaceKind={beginnerWorkspaceKind} />}
        {metadata && <ConfigurationLayout />}
        {path === "." && <section><h3 className={cx("inspector-subheading")}>Workspaces</h3><dl className={cx("inspection-facts")}>
          {Object.entries(config.workspaces).map(([id, workspace]) => <div key={id}><dt>{id}</dt><dd><code>{workspace.root}</code></dd></div>)}
        </dl></section>}
        {technical && <p className={cx("inspector-intro")}>{technical.language}</p>}
        {!metadata && description && ((guide.label !== "Other" && !isWorkspace) || (isWorkspace && pkg?.contract)) && <p className={cx("inspector-intro")}>{description}</p>}
        {unitNavigation}
        {!metadata && <RepositoryObligations applications={inspection.ruleApplications} treeRole={inspection.role} report={report} onSelectPath={onSelect} />}
        {currentEntry?.content !== undefined && <details className={cx("inspector-disclosure layout-example")} data-testid="seed-content-preview"><summary>Full file content</summary><pre><code>{currentEntry.content}</code></pre></details>}
        <RepositoryInspectionDetails config={config} selection={inspection} />
      </Tabs.Content>
      <Tabs.Content value="checks"><NodeChecks emptyNavigation={unitNavigation} coverage={coverage} renderRuleReference={renderRuleReference}
        explanationFor={(id) => (inspection.node?.rules.includes(id) || inspection.ruleApplications.some(({ ruleId }) => ruleId === id)) ? null : "This location lists the rule without a matching rule application. Open its reference for details."}
        onInspectRule={(ruleId) => { setInspectedRuleId(ruleId); onTabChange("rule"); }} /></Tabs.Content>
      <Tabs.Content value="decisions"><RepositoryDecisions config={config} inspection={inspection} app={app} onSelect={onSelect} onConfigureChoice={onConfigureChoice} /></Tabs.Content>
      <Tabs.Content value="rule">{selectedRule ? <RepositoryRuleExplanation inspection={inspection} rule={selectedRule} renderRuleReference={renderRuleReference} /> : <RuleInspectorPrompt onBrowse={() => onTabChange("checks")} />}</Tabs.Content>
  </LocationInspector>;
}
