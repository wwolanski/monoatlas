import { getRepositoryDesignCoverage } from "@monoatlas/analyzer/architecture";
import { Tabs } from "@radix-ui/themes";
import { FileText, Folder, Settings2 } from "lucide-react";
import { useMemo, useState } from "react";

import { workspaceKindLabels } from "@explorer/shared/ui/architecture/model/workspace-owners.js";
import { packageResponsibilities, workspacePresentation } from "@explorer/shared/ui/architecture/model/workspace-presentation.js";

import { BeginnerOverview } from "@explorer/features/architecture-explorer/ui/components/inspector/beginner-overview.js";
import { LocationInspector, RuleInspectorPrompt } from "@explorer/features/architecture-explorer/ui/components/inspector/location-inspector.js";
import { NodeChecks } from "@explorer/features/architecture-explorer/ui/components/inspector/node-checks.js";
import { RepositoryDecisions, UnitLocations } from "@explorer/features/architecture-explorer/ui/components/inspector/repository-decisions.js";
import { RepositoryInspectionDetails } from "@explorer/features/architecture-explorer/ui/components/inspector/repository-inspection-details.js";
import { RepositoryRuleExplanation } from "@explorer/features/architecture-explorer/ui/components/inspector/repository-rule-explanation.js";
import { cx } from "@explorer/features/architecture-explorer/ui/components/styles.js";

import type { RenderRuleReference } from "@explorer/shared/ui/rule-reference.types.js";
import type { ServerArchitectureConfig, RepositoryModelConfig, RepositoryModelInspection, RepositoryModelReference, SeedProjectEntry } from "@monoatlas/analyzer/architecture";
import type { ReactElement, ReactNode } from "react";

interface RepositoryPathInspectorProps {
  config: RepositoryModelConfig;
  reference?: RepositoryModelReference;
  selection: RepositoryModelInspection;
  entry?: SeedProjectEntry;
  icon?: ReactNode;
  activeTab: string;
  onTabChange: (tab: string) => void;
  onSelect: (path: string) => void;
  renderRuleReference: RenderRuleReference;
}

const serverRoleDescriptions: Record<keyof ServerArchitectureConfig["layers"], string> = {
  domain: "Business rules and types that can run independently of the server framework.",
  application: "Use cases that coordinate the module’s business rules and dependencies.",
  infrastructure: "Implementations that connect the module to storage and external services.",
  composition: "Wiring that connects the module’s use cases to their implementations.",
  presentation: "Handlers that translate incoming requests into calls to the module’s use cases.",
};

function ConfigurationLayout(): ReactElement {
  return <section><h3 className={cx("inspector-subheading")}>Configuration layout</h3>
    <p className={cx("inspector-intro")}>The seed writes all workspace declarations to <code>.monoatlas/config.yaml</code>. Larger repositories can split sections into YAML files under <code>config/</code> using <code>!include</code>.</p>
    <details className={cx("inspector-disclosure layout-example")}><summary>Layout in an existing repository</summary>
      <pre><code>{"applications:\n  web: !include config/applications/web.yaml\ntooling: !include config/tooling.yaml"}</code></pre>
      <p>Custom checks can live in <code>rules/</code>. Change requests and saved reports accumulate under <code>changes/</code> and <code>reports/</code> as the repository is used.</p>
    </details>
  </section>;
}

export function RepositoryPathInspector({ config, reference, selection: inspection, entry, icon, activeTab, onTabChange, onSelect, renderRuleReference }: RepositoryPathInspectorProps): ReactElement {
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
  const role = inspection.role?.replaceAll("-", " ");
  const owner = inspection.applicationId ?? inspection.packageId ?? (inspection.owner?.kind === "technical" ? inspection.owner.technicalId : inspection.workspaceId);
  const context = [kindLabel, owner, role].filter(Boolean).join(" · ");
  const title = path === "." ? "Repository" : path.split("/").filter(Boolean).at(-1) ?? "Location";
  const selectedRule = coverage.rules.find(({ ruleId }) => ruleId === inspectedRuleId);
  const scopeDescription = pkg?.contract ? packageResponsibilities[pkg.contract.kind].description : ownerKind ? workspacePresentation[ownerKind].description : undefined;
  const unitNavigation = app && (path === app.root || path === app.paths.units) ? <UnitLocations units={app.units} onSelect={onSelect} /> : null;
  const serverDescription = inspection.server && inspection.role && Object.hasOwn(serverRoleDescriptions, inspection.role)
    ? serverRoleDescriptions[inspection.role as keyof typeof serverRoleDescriptions] : undefined;
  const description = technical?.reason ?? inspection.reason ?? (currentEntry?.kind === "file" ? currentEntry.description : undefined) ??
    serverDescription ?? (inspection.node && "description" in inspection.node ? inspection.node.description : scopeDescription);
  const beginnerWorkspaceKind = ownerKind === "react-client" || ownerKind === "node-server" || ownerKind === "package" ? ownerKind : undefined;
  const locationKind = inspection.node?.kind ?? currentEntry?.kind ?? "directory";
  return <LocationInspector title={title} subtitle={metadata ? "Repository configuration" : context} path={path}
    icon={icon ?? <Icon />} color={ownerKind === "node-server" ? "green" : ownerKind === "package" ? "amber" : ownerKind === "react-client" ? "violet" : "gray"}
    checkCount={coverage.rules.length} activeTab={activeTab} onTabChange={onTabChange}>
      <Tabs.Content value="overview" className={cx("node-tab-content")}>
        {!metadata && <BeginnerOverview role={inspection.role ?? ownerKind ?? "other"} kind={locationKind}
          description={beginnerWorkspaceKind ? undefined : description} workspaceKind={beginnerWorkspaceKind} />}
        {metadata && <ConfigurationLayout />}
        {path === "." && <section><h3 className={cx("inspector-subheading")}>Workspaces</h3><dl className={cx("inspection-facts")}>
          {Object.entries(config.workspaces).map(([id, workspace]) => <div key={id}><dt>{id}</dt><dd><code>{workspace.root}</code></dd></div>)}
        </dl></section>}
        {technical && <p className={cx("inspector-intro")}>{technical.language}</p>}
        {!metadata && description && <p className={cx("inspector-intro")}>{description}</p>}
        {unitNavigation}
        {currentEntry?.content !== undefined && <details className={cx("inspector-disclosure layout-example")} data-testid="seed-content-preview"><summary>Full file content</summary><pre><code>{currentEntry.content}</code></pre></details>}
        <RepositoryInspectionDetails config={config} selection={inspection} />
      </Tabs.Content>
      <Tabs.Content value="checks"><NodeChecks emptyNavigation={unitNavigation} coverage={coverage} renderRuleReference={renderRuleReference}
        explanationFor={(id) => (inspection.node?.rules.includes(id) || inspection.ruleApplications.some(({ ruleId }) => ruleId === id)) ? null : "This location lists the rule without a matching rule application. Open its reference for details."}
        onInspectRule={(ruleId) => { setInspectedRuleId(ruleId); onTabChange("rule"); }} /></Tabs.Content>
      <Tabs.Content value="decisions"><RepositoryDecisions config={config} inspection={inspection} app={app} onSelect={onSelect} /></Tabs.Content>
      <Tabs.Content value="rule">{selectedRule ? <RepositoryRuleExplanation inspection={inspection} rule={selectedRule} renderRuleReference={renderRuleReference} /> : <RuleInspectorPrompt onBrowse={() => onTabChange("checks")} />}</Tabs.Content>
  </LocationInspector>;
}
