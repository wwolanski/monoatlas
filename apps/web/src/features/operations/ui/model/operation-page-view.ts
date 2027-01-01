import type { useOperationRun } from "@web/features/operations/ui/hooks/use-operation-run.js";
import { readFastifyRouteReview } from "@web/features/operations/ui/model/fastify-route-review.model.js";
import { argsPreview, makeOperationItems, toArgs, visibleMutation, visibleOptionEntries } from "@web/features/operations/ui/model/operation-form.js";
import type { OperationItem } from "@web/features/operations/ui/model/operation-form.types.js";
import type { readOperationQuery } from "@web/features/operations/ui/model/operation-query.js";
import { browserOperationCatalog } from "@web/features/operations/ui/operation-catalog.js";
import { normalizeTestingReport } from "@web/features/test-system/index.js";

import type { BrowserOperationArgument, BrowserOperationCommand, BrowserOperationTopic } from "@monoatlas/cli/operations";

type Query = ReturnType<typeof readOperationQuery>;
type RouteSelection = { applicationId: string; fingerprint: string; keys: string[] } | null;
const operationItems = makeOperationItems(browserOperationCatalog);
const analysisTraceCommands = new Set(["check", "lint", "repo", "typecheck", "dead-code"]);

export function operationRunView({ run, fullStdout, selection, testTopic, positionals, routeSelection }: {
  run: ReturnType<typeof useOperationRun>["run"]; fullStdout: string | null; selection: Query["selection"]; testTopic: string; positionals: Query["positionals"]; routeSelection: RouteSelection;
}): {
  testingInspection: ReturnType<typeof normalizeTestingReport> | null;
  analysisFinal: NonNullable<NonNullable<ReturnType<typeof useOperationRun>["run"]>["analysis"]>["final"];
  traceEligible: boolean; canInspectReport: boolean; selectedApplicationId: string | undefined;
  routeReview: ReturnType<typeof readFastifyRouteReview>; selectedRouteKeys: string[];
} {
  const routeInspection = run?.state === "completed" && run.args?.[0] === "routes" && !run.args.includes("--adopt")
    ? readFastifyRouteReview(fullStdout ?? run.stdout)
    : null;
  const testingInspection = (() => {
    if (selection.command !== "tests" || testTopic !== "inspect" || run?.state !== "completed" || !run.stdout) return null;
    try {
      const report = normalizeTestingReport(JSON.parse(fullStdout ?? run.stdout));
      return report.kind === "inspection" ? report : null;
    } catch { return null; }
  })();
  const analysisFinal = run?.analysis?.final;
  const reportCommandMatches = analysisFinal?.kind !== "committed" || run?.args?.[0] === analysisFinal.command;
  const traceEligible = analysisTraceCommands.has(run?.args?.[0] ?? "");
  const outputOnlyView = !traceEligible || !run?.analysis || run.analysis.channel === "unavailable";
  const canInspectReport = outputOnlyView || (analysisFinal?.kind === "committed"
    && analysisFinal.reportVersion === "monoatlas.analysis/v2" && reportCommandMatches && Boolean(analysisFinal.evidenceFingerprint));
  const selectedApplicationId = positionals["<applicationId>"]?.trim();
  const routeReview = selection.command === "routes" && routeInspection?.applicationId === selectedApplicationId
    ? routeInspection : null;
  const selectedRouteKeys = routeReview && routeSelection?.applicationId === routeReview.applicationId
    && routeSelection.fingerprint === routeReview.fingerprint ? routeSelection.keys : [];

  return { testingInspection, analysisFinal, traceEligible, canInspectReport, selectedApplicationId, routeReview, selectedRouteKeys };
}

export function operationFormView({ selection, search, testTopic, helpTopic, planTopic, positionals, options, seedInput }: Query & { seedInput: string | null }): {
  command: BrowserOperationCommand; form: NonNullable<BrowserOperationCommand["forms"]>[number] | undefined;
  activeTopic: BrowserOperationTopic | undefined; argsSchema: BrowserOperationArgument[]; filteredItems: OperationItem[]; groups: string[];
  optionEntries: ReturnType<typeof visibleOptionEntries>; args: string[]; preview: string; terminalCommand: string;
  hasRequiredValues: boolean; hasRequiredOptions: boolean; requiresReview: boolean; commandExamples: string[]; item: OperationItem;
} {
  const command = browserOperationCatalog.commands[selection.command] ?? browserOperationCatalog.commands.check;
  const form = command.forms?.find((candidate) => candidate.id === selection.form) ?? command.forms?.[0];
  const activeTopic: BrowserOperationTopic | undefined = selection.command === "tests" ? browserOperationCatalog.topics.tests[testTopic] : undefined;
  const formArguments = form?.arguments ?? command.arguments;
  const argsSchema: BrowserOperationArgument[] = selection.command === "help" || (selection.command === "inspect-rule" && form?.id !== "builtin") ? [] : selection.command === "tests"
    ? formArguments.slice(1)
    : formArguments;
  const filteredItems = operationItems.filter((item) => (search.trim() || item.kind === "command") && `${item.title} ${item.description} ${item.group}`.toLowerCase().includes(search.toLowerCase()));
  const groups = [...new Set(filteredItems.map((item) => item.group))];
  const optionEntries = visibleOptionEntries(selection.command, command, activeTopic).filter(([flag]) =>
    (selection.command !== "inspect-rule" || !["--provider-rule", "--workspace"].includes(flag) || form?.requiredOptions?.includes(flag))
      && (selection.command !== "routes" || !["--adopt", "--adopt-weaker", "--expected-fingerprint", "--save", "--format"].includes(flag)));
  const argsCommand = { ...command, options: Object.fromEntries(optionEntries) };
  const args = toArgs(selection.command, argsCommand, form?.id ?? "", positionals, options, testTopic, helpTopic);
  const preview = argsPreview(args);
  const terminalCommand = seedInput ? `${preview} <<'MONOATLAS_DESIGN'\n${seedInput}\nMONOATLAS_DESIGN` : preview;
  const hasRequiredValues = argsSchema.filter((argument) => argument.required).every((argument) => (positionals[argument.name] ?? "").trim());
  const hasRequiredOptions = (form?.requiredOptions ?? []).every((flag) => String(options[flag] ?? "").trim());
  const topicMutation = selection.command === "tests" ? activeTopic?.mutation
    : selection.command === "plan" ? browserOperationCatalog.topics.plan[planTopic]?.mutation : undefined;
  const requiresReview = visibleMutation(command, options, topicMutation, selection.command === "tests" ? testTopic : undefined);
  const commandExamples = activeTopic?.examples ?? command.examples;
  const selectedItem = operationItems.find((item) => item.command === selection.command
    && ((item.kind === "test-topic" && item.topic === testTopic)
      || (item.kind === "help-topic" && item.topic === helpTopic)
      || (item.kind === "plan-topic" && item.topic === planTopic)
      || (item.kind === "command" && !activeTopic && selection.command !== "plan" && (selection.command !== "help" || !helpTopic))));
  const item = selectedItem ?? operationItems.find((entry) => entry.id === `command:${selection.command}`) ?? operationItems[0];

  return { command, form, activeTopic, argsSchema, filteredItems, groups, optionEntries, args, preview, terminalCommand, hasRequiredValues, hasRequiredOptions, requiresReview, commandExamples, item };
}

export function routePlanArgs(routeReview: ReturnType<typeof readFastifyRouteReview>, applicationId: string | undefined, keys: string[], path: string): { args: string[]; preview: string } {
  const args = !routeReview || !applicationId ? [] : ["routes", applicationId, ...keys.flatMap((key) => {
    const route = routeReview.routes.find((entry) => `${entry.method} ${entry.url}` === key);
    return route?.weakens ? ["--adopt-weaker", key] : ["--adopt", key];
  }), "--expected-fingerprint", routeReview.fingerprint, "--save", path.trim(), "--format", "json", "--full"];
  return { args, preview: argsPreview(args) };
}

export function savedRoutePlanPath(run: ReturnType<typeof useOperationRun>["run"], fullStdout: string | null): string | null {
  if (run?.state !== "completed" || run.args?.[0] !== "routes" || !run.args.includes("--adopt")) return null;
  try {
    const parsed: unknown = JSON.parse(fullStdout ?? run.stdout);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const saved = (parsed as Record<string, unknown>).saved;
    if (typeof saved === "object" && saved !== null && typeof (saved as Record<string, unknown>).path === "string") {
      return (saved as Record<string, unknown>).path as string;
    }
  } catch { /* The regular result panel reports malformed command output. */ }
  return null;
}
