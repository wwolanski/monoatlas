import { IconButton, Tooltip } from "@radix-ui/themes";
import { CircleCheck, CircleHelp, CircleX, ClipboardCheck, Clock3, EyeOff, PlugZap, PowerOff, ShieldOff, SkipForward, TriangleAlert, Unplug, type LucideIcon } from "lucide-react";
import { type ReactElement } from "react";

import { RuleBadge } from "@explorer/shared/ui/components/rule-badge.js";

import { cx } from "@explorer/features/architecture-explorer/ui/components/styles.js";

import type { ControlCoverage, ControlStatus } from "@monoatlas/analyzer/architecture";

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
  return <Tooltip side="left" delayDuration={200} maxWidth="360px" content={<div className={cx("control-status-tooltip")}>
    <strong><RuleBadge code={rule.ruleId} /> {label}</strong><p>{description}</p>
    <p>Configuration: {configuration}. Path exception: {exception}.</p>
    {rule.executors.map(({ executor, availability, status, error }) => <p key={`${executor.provider}:${executor.integration}:${executor.rule}`}>{executor.provider} / {executor.integration}: availability {availability}, status {statuses[status].label}.{error && ` ${error}`}</p>)}
    {rule.findings.length > 0 && <p>{rule.findings.length} reported finding{rule.findings.length === 1 ? "" : "s"}.</p>}
  </div>}><IconButton type="button" size="1" variant="ghost" color={color} className={cx("control-status-button")} data-status={rule.status} aria-label={`Control status for ${rule.ruleId}: ${label}`}><Icon size={16} aria-hidden="true" /></IconButton></Tooltip>;
}
