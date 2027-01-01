import type { ProviderContext } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { Application, Finding, Server, ServerAnalysis } from "#src/features/analysis/composition/workspace-server-analysis.types.js";
import type { Owner } from "#src/features/analysis/domain/evidence-plan.types.js";
import type { collectServerEffectFacts } from "#src/features/analysis/infrastructure/eslint/server-effect-facts.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import type { collectFastifyKnipEntries } from "#src/features/repository/observations.js";
import type { collectFastifyFacts, collectServerRuntimeFacts } from "#src/features/repository/typescript.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";
import { collectRuleDefinitions } from "#src/features/rules/validation.js";

const definitions = new Map(collectRuleDefinitions(lintMessageRegistry).map(({ definition }) => [definition.code, definition]));
const inside = (parent: string | null | undefined, child: string | null | undefined) => child === parent || (parent === "."
  ? typeof child === "string" && child.length > 0 && !child.startsWith("/") && !child.split("/").some((part) => part === "." || part === "..")
  : typeof child === "string" && child.startsWith(`${parent}/`));
const joinWorkspacePath = (parent: string, child: string) => parent === "." ? child : `${parent}/${child}`;

function renderFix(template: string, templateData: unknown = {}) {
  return template.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_match, key) => {
    if (key === "entrypoint" && templateData && typeof templateData === "object" && "entrypoint" in templateData && typeof templateData.entrypoint === "string" && templateData.entrypoint.length > 0) {
      return templateData.entrypoint;
    }
    return "the declared target";
  });
}

function asDiagnostic(finding: Finding, control: ReturnType<typeof getRuleControl>, ruleApplicationId: string) {
  const definition = definitions.get(finding.ruleId);
  if (!definition) throw new TypeError(`Unregistered server architecture finding: ${finding.ruleId}`);
  const details = typeof finding.details === "string" ? finding.details : definition.summary;
  const location = finding.path ? { file: finding.path,
    ...(Number.isInteger(finding.line) && (finding.line ?? 0) > 0 ? { line: finding.line } : {}),
    ...(Number.isInteger(finding.column) && (finding.column ?? 0) > 0 ? { column: finding.column } : {}) } : undefined;
  return createDiagnostic({
    ruleId: finding.ruleId,
    capability: definition.capability ?? `architecture.server.${finding.ruleId.toLowerCase()}`,
    provider: { id: "monoatlas", rule: "server-architecture", version: "1" },
    severity: (finding.severity ?? control.severity ?? definition.defaultSeverity ?? "error") as ReturnType<typeof createDiagnostic>["severity"],
    certainty: (definition.certainty ?? "static-approximation") as ReturnType<typeof createDiagnostic>["certainty"],
    ...(location ? { location } : {}),
    message: `${details} ${renderFix(definition.fix, finding.templateData)}`,
    evidence: { ...finding, ...(ruleApplicationId ? { ruleApplicationId } : {}) },
    fix: { available: false, automatic: false },
  });
}


export function projectServerFindings({ findings, applicationsForRules, app, tooling, repositoryRoot }: {
  findings: Finding[]; applicationsForRules: Application[]; app: Server;
  tooling: NonNullable<ProviderContext["config"]["tooling"]>; repositoryRoot: string;
}): { findingsWithApplications: (Finding & { ruleApplicationId?: string })[]; diagnostics: ServerAnalysis["diagnostics"] } {
  const applicationForFinding = (finding: Finding) => {
    const candidates = applicationsForRules.filter((entry) => entry.ruleId === finding.ruleId &&
      (entry.paths ?? []).some((target) => inside(target, finding.path)));
    return candidates.find((entry) => finding.method && finding.url && (entry.parameters?.routes as {method: string; url: string; file: string}[] | undefined)?.some((route) =>
      route.method === finding.method && route.url === finding.url && joinWorkspacePath(app.root, route.file) === finding.path)) ?? candidates[0];
  };
  const findingsWithApplications = findings.map((finding) => {
    const application = applicationForFinding(finding);
    return { ...finding, ...(application?.id ? { ruleApplicationId: application.id } : {}) };
  });
  const diagnostics = findingsWithApplications.flatMap((finding) => {
    const ruleApplication = applicationForFinding(finding);
    if (!ruleApplication) return [];
    const rules = { ...tooling.rules, ...app.rules };
    const control = getRuleControl(rules, finding.ruleId);
    if (!isRuleEnabled(rules, finding.ruleId, finding.path ?? app.root, { root: repositoryRoot })) return [];
    return [asDiagnostic(finding, control, ruleApplication.id)];
  });
  return { findingsWithApplications, diagnostics };
}

export function serverSourceErrors({ effectFacts, fastifyFacts, runtimeFacts, knipFacts, eligibleFiles, owner }: {
  effectFacts: ReturnType<typeof collectServerEffectFacts>; fastifyFacts: Pick<ReturnType<typeof collectFastifyFacts>, "errors">;
  runtimeFacts: ReturnType<typeof collectServerRuntimeFacts>; knipFacts: ReturnType<typeof collectFastifyKnipEntries>;
  eligibleFiles: Set<string>; owner: Owner;
}): ServerAnalysis["errors"] {
  const observedFileErrors = new Set(effectFacts.errors.map(({ field }) => field).filter((file) => eligibleFiles.has(file)));
  const additionalSourceErrors = [...fastifyFacts.errors, ...runtimeFacts.errors.map((error) => ({ stage: "server-runtime", ...error }))]
    .filter(({ path }) => {
      if (!path || !eligibleFiles.has(path)) return true;
      if (observedFileErrors.has(path)) return false;
      observedFileErrors.add(path);
      return true;
    });
  return [...effectFacts.errors, ...additionalSourceErrors, ...knipFacts.errors].map((error) => ({ ...error, owner, stage: "stage" in error ? error.stage : "server-architecture" }));
}

export function serverObservationStatus(hasErrors: boolean, hasUnknown: boolean): "error" | "unknown" | "observed" {
  return hasErrors ? "error" : hasUnknown ? "unknown" : "observed";
}
