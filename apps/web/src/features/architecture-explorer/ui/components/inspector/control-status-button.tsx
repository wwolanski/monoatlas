import { IconButton, Tooltip } from "@radix-ui/themes";
import { CircleCheck, CircleHelp, CircleX, ClipboardCheck, Clock3, EyeOff, PlugZap, PowerOff, ShieldOff, SkipForward, TriangleAlert, Unplug } from "lucide-react";

import { RuleBadge } from "@web/shared/ui/components/rule-badge.js";

import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";

import type { ControlCoverage, ControlStatus } from "@monoatlas/analyzer/architecture";
import type { LucideIcon } from "lucide-react";
import type { ReactElement } from "react";

type RuleControl = ControlCoverage["rules"][number];

const statuses: Record<ControlStatus, { label: string; description: string; Icon: LucideIcon; color: "gray" | "green" | "amber" | "red" | "blue" }> = {
  "not-run": { label: "Not run", description: "This check has not been run for this location.", Icon: Clock3, color: "gray" },
  "out-of-scope": { label: "Out of scope", description: "This rule has no applicable application for this location. No pass result is implied.", Icon: SkipForward, color: "gray" },
  disabled: { label: "Disabled", description: "This rule is disabled in repository configuration.", Icon: PowerOff, color: "gray" },
  excepted: { label: "Excepted", description: "A configured exception excludes this location from the rule.", Icon: ShieldOff, color: "gray" },
  ignored: { label: "Ignored", description: "This location is ignored for the rule.", Icon: EyeOff, color: "gray" },
  unavailable: { label: "No executor", description: "No available executor can run this rule.", Icon: Unplug, color: "amber" },
  "provider-disabled": { label: "Provider disabled", description: "The providers for this rule are disabled.", Icon: PlugZap, color: "gray" },
  "command-excluded": { label: "Not selected by command", description: "This command did not select any of the rule's executors.", Icon: SkipForward, color: "gray" },
  failed: { label: "Execution failed", description: "An executor failed. This does not establish whether the source passes the check.", Icon: CircleX, color: "red" },
  violations: { label: "Violations", description: "Findings were reported for this location.", Icon: TriangleAlert, color: "amber" },
  passed: { label: "Passed", description: "The check completed for this location with no reported violations.", Icon: CircleCheck, color: "green" },
  unknown: { label: "Unknown", description: "There is no conclusive execution evidence for this location.", Icon: CircleHelp, color: "gray" },
  review: { label: "Needs review", description: "This rule needs human review rather than an automatic pass or failure.", Icon: ClipboardCheck, color: "blue" },
};

export function ControlStatusButton({ rule }: { rule: RuleControl }): ReactElement {
  const { label, description, Icon, color } = statuses[rule.status];
  const configuration = rule.configuration.enabled === null ? "unknown" : rule.configuration.enabled ? "enabled" : "disabled";
  const exception = rule.configuration.excepted === null ? "unknown" : rule.configuration.excepted ? "matched" : "none";
  const applications = rule.applications ?? [];
  return <Tooltip side="left" delayDuration={200} maxWidth="360px" content={<div className={cx("control-status-tooltip")}>
    <strong><RuleBadge code={rule.ruleId} /> {label}</strong><p>{description}</p>
    <p>Configuration: {configuration}. Path exception: {exception}.</p>
    {rule.executors.map(({ executor, availability, status, error }) => <p key={`${executor.provider}:${executor.integration}:${executor.rule}`}>{executor.provider} / {executor.integration}: availability {availability}, status {statuses[status].label}.{error && ` ${error}`}</p>)}
    {rule.findings.length > 0 && <p>{rule.findings.length} reported finding{rule.findings.length === 1 ? "" : "s"}.</p>}
    {applications.length > 0 && <section aria-label="Rule application coverage"><strong>Applications ({applications.length})</strong>
      {applications.map((application) => <div key={application.id}>
        <p>{application.owner} · {application.scope} · {application.applicability}</p>
        <p>Target: {application.target.paths.join(", ") || "no paths"}{application.target.excludedPaths?.length
          ? `; excluded ${application.target.excludedPaths.join(", ")}` : ""}</p>
        {application.assessmentStatus === "not-run" && <p>No persisted run record was supplied; assessment has not run.</p>}
        {application.assessmentStatus === "not-in-run" && <p>This application is absent from the supplied run record.</p>}
        {application.assessmentStatus === "incomplete" && <p>Run evidence is incomplete for this application.</p>}
        {application.obligations?.map((obligation) => <div key={obligation.obligationId}>
          <p>{obligation.workspaceRoot ?? obligation.kind}: {obligation.assessment?.verdict ?? obligation.selection ?? "no assessment"}
            {obligation.assessment?.gaps.length ? ` · gaps: ${obligation.assessment.gaps.join(", ")}` : ""}</p>
          {obligation.bindings.map((binding) => <div key={binding.bindingId}>
            <p>{binding.executor.provider}/{binding.executor.integration}/{binding.executor.rule}: {binding.selected === null
              ? "selection unknown" : binding.selected ? "selected" : "not selected"}; {binding.enabled ? "enabled" : "disabled"};
              {binding.available === null ? "availability unknown" : binding.available ? "available" : "unavailable"}
              {binding.reason ? ` (${binding.reason})` : ""}</p>
            {binding.evidence.map((item) => <p key={item.evidenceId}>Evidence {item.status}, {item.freshness}; recognized {item.recognized.join(", ") || "none"};
              covered {item.covered.join(", ") || "none"}{item.findings.some(({ exception: matched }) => matched)
                ? `; exception ${item.findings.map(({ exception: matched }) => matched).filter(Boolean).join(", ")}` : ""}</p>)}
          </div>)}
        </div>)}
      </div>)}
    </section>}
  </div>}><IconButton type="button" size="1" variant="ghost" color={color} className={cx("control-status-button")} data-status={rule.status} aria-label={`Control status for ${rule.ruleId}: ${label}`}><Icon size={16} aria-hidden="true" /></IconButton></Tooltip>;
}
