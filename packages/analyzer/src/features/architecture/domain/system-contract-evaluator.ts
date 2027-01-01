import type { RepositoryRuleApplication, RepositorySystemConfig } from "#src/features/architecture/domain/repository-model.types.js";

type SystemApplication = Pick<RepositoryRuleApplication, "id" | "target" | "applicability" | "ruleId"> & {
  origins?: readonly unknown[];
};
type UnknownFact = { ruleId: string; path: string | null; reason: string };
type CheckError = { ruleId: string; ruleApplicationId: string; field: string | null; code: string; message: string };
interface FactStatus {
  status?: string;
  error?: { field?: string; code?: string; message?: string };
}
interface CheckFact extends FactStatus {
  reason?: string | null;
  reasons?: readonly string[];
  unknown?: readonly string[];
}
interface SystemFacts {
  unknown?: readonly UnknownFact[];
  operations?: Record<string, CheckFact>;
  consumers?: Record<string, CheckFact>;
  artifacts?: Record<string, CheckFact>;
  environment?: Record<string, FactStatus & {
    unknown?: readonly Omit<UnknownFact, "ruleId">[];
    uses?: readonly { key: string; path: string; line?: number; builtIn?: boolean }[];
  }>;
  authentication?: Record<string, FactStatus & {
    scopes?: readonly { registersPlugin: boolean; hasPreHandler: boolean; hasJwtVerify?: boolean | null; functionName: string; path: string }[];
    route?: { status: string; routeJwtVerify?: boolean | null };
    sourceSelection?: string;
  }>;
}

function applicationId(entry: SystemApplication) {
  const origin = entry.origins?.[0];
  return origin && typeof origin === "object" && "id" in origin && typeof origin.id === "string"
    ? origin.id : entry.target.id.split(":").at(-1)!;
}
const outcome = (ruleId: string, path: string | null, message: string, evidence: object, certainty = "static-approximation") => ({
  ruleId, path, message, evidence, certainty,
});

function factOutcome(ruleId: string, path: string | null, fact: CheckFact | undefined, unknown: UnknownFact[], errors: CheckError[], application: SystemApplication, label: string) {
  if (!fact) {
    unknown.push({ ruleId, path, reason: `No static facts were collected for ${label}.` });
  } else if (fact.status === "violation") {
    const reason = fact.reason ?? fact.reasons?.join(" ") ?? `The ${label} does not satisfy its declaration.`;
    return outcome(ruleId, path, reason, fact);
  } else if (fact.status === "unknown") {
    unknown.push({ ruleId, path, reason: fact.reason ?? fact.unknown?.join(" ") ?? `The ${label} could not be recognized statically.` });
  } else if (fact.status === "error") {
    errors.push({ ruleId, ruleApplicationId: application.id, field: fact.error?.field ?? path,
      code: fact.error?.code ?? "checker-error", message: fact.error?.message ?? `Could not collect facts for ${label}.` });
  }
  return null;
}

/** Pure policy evaluation over resolved declarations and bounded adapter facts.
 */
export function evaluateSystemContracts({ model, applications = [], facts }: { model?: { system?: RepositorySystemConfig }; applications?: readonly SystemApplication[]; facts?: SystemFacts } = {}): { findings: ReturnType<typeof outcome>[]; unknown: UnknownFact[]; errors: CheckError[] } {
  const system = model?.system;
  if (!system) return { findings: [], unknown: [], errors: [] };
  const findings = [];
  const unknown = [...(facts?.unknown ?? [])];
  const errors: CheckError[] = [];

  const evaluateBrowserEnvironment = (application: SystemApplication, path: string | null) => {
    const appId = application.target.owner;
    const browser = facts?.environment?.[appId];
    if (browser?.status === "error") {
      errors.push({ ruleId: application.ruleId, ruleApplicationId: application.id,
        field: browser.error?.field ?? path, code: browser.error?.code ?? "checker-error",
        message: browser.error?.message ?? `Could not collect browser environment facts for ${appId}.` });
      return;
    }
    for (const item of browser?.unknown ?? []) unknown.push({ ruleId: application.ruleId, ...item });
    for (const use of browser?.uses ?? []) {
      if (use.builtIn) continue;
      const declaration = system.environment.keys[use.key];
      const permitted = declaration?.classification === "public" &&
        declaration.browserExports.includes(appId) && declaration.browserUses.includes(appId);
      if (!permitted) findings.push({ ...outcome(application.ruleId, use.path,
        declaration
          ? `Browser application ${appId} uses environment key ${use.key}, which is not declared public for both export and use.`
          : `Browser application ${appId} uses undeclared environment key ${use.key}.`,
        { ...use, applicationId: appId, declaration: declaration ?? null }), line: use.line });
    }
  };

  const evaluateAuthentication = (application: SystemApplication, id: string, path: string | null) => {
    const fact = facts?.authentication?.[id];
    if (fact?.status === "error") {
      errors.push({ ruleId: application.ruleId, ruleApplicationId: application.id,
        field: fact.error?.field ?? path, code: fact.error?.code ?? "checker-error",
        message: fact.error?.message ?? `Could not collect authentication facts for operation ${id}.` });
      return null;
    }
    const scope = fact?.scopes?.find((candidate) => candidate.registersPlugin && candidate.hasPreHandler);
    const verifiedScope = scope?.hasJwtVerify === true;
    const verifiedRoute = fact?.route?.status === "matched" && fact.route.routeJwtVerify === true;
    if (verifiedRoute || verifiedScope) return null;
    if (scope && scope.hasJwtVerify === false) {
      return outcome(application.ruleId, path,
        `Authenticated operation ${id} is registered in ${scope.functionName}, but its preHandler does not call request.jwtVerify().`,
        { operationId: id, applicationId: application.target.owner, mechanism: "authenticated-scope", source: scope.path });
    }
    unknown.push({ ruleId: application.ruleId, path,
      reason: fact?.sourceSelection === "excluded"
        ? "Authentication implementation sources are excepted from this check."
        : "Could not statically establish request.jwtVerify() for this authenticated operation; custom wrappers, role checks, and dynamic registration remain unknown." });
    return null;
  };

  for (const application of applications) {
    if (application.applicability !== "applicable") continue;
    const id = applicationId(application);
    const path = application.target.paths?.[0] ?? null;
    let finding = null;
    switch (application.ruleId) {
      case "API-008":
        finding = factOutcome(application.ruleId, path, facts?.operations?.[id], unknown, errors, application, `operation ${id}`);
        break;
      case "API-009":
        finding = factOutcome(application.ruleId, path, facts?.consumers?.[id], unknown, errors, application, `consumer ${id}`);
        for (const reason of facts?.consumers?.[id]?.unknown ?? []) unknown.push({ ruleId: application.ruleId, path, reason });
        break;
      case "ARTIFACT-001":
        finding = factOutcome(application.ruleId, system.artifacts[id]?.path ?? path, facts?.artifacts?.[id],
          unknown, errors, application, `artifact ${id}`);
        break;
      case "ENV-001": {
        const declaration = system.environment.keys[id];
        const appId = application.target.owner;
        if (declaration?.classification === "secret" && declaration.browserExports.includes(appId)) {
          finding = outcome(application.ruleId, path,
            `Secret environment key ${id} is declared for browser export to application ${appId}.`,
            { key: id, applicationId: appId, classification: declaration.classification }, "deterministic");
        }
        break;
      }
      case "ENV-002":
        evaluateBrowserEnvironment(application, path);
        break;
      case "AUTH-001": {
        const operation = system.operations[id];
        const access = system.authentication.routes[id]?.access;
        if (operation && !access) findings.push(outcome(application.ruleId, operation.source,
          `Route ${operation.method} ${operation.path} has no explicit access declaration while authentication is active for ${operation.owner}.`,
          { operationId: id, applicationId: operation.owner, authenticationActive: true }, "deterministic"));
        break;
      }
      case "AUTH-002":
        finding = evaluateAuthentication(application, id, path);
        break;
      default:
        unknown.push({ ruleId: application.ruleId, path, reason: "No system contract evaluator is registered for this rule." });
    }
    if (finding) findings.push(finding);
  }

  return { findings, unknown, errors };
}
