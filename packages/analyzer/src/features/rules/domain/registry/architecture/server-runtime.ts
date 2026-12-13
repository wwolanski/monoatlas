import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleDefinition, RuleSchema } from "#src/features/rules/domain/registry/model.types.js";
import { closedParametersSchema } from "#src/features/rules/domain/registry/parameter-schemas.js";

const text = { type: "string", minLength: 1 };
const array = (items: RuleSchema) => ({ type: "array", items });
const file = { file: text };
const entry = { ...file, export: text };
const startup = { entry: closedParametersSchema(entry),
  bootstrap: closedParametersSchema({ ...file, export: { anyOf: [text, { type: "null" }] } }) };
const identities = { ids: array(text) };
const handlers = { handlers: array(closedParametersSchema({ id: text, module: text, export: text })) };
const schedules = { schedules: array({ anyOf: [
  closedParametersSchema({ id: text, everyMs: { type: "integer", minimum: 1 } }),
  closedParametersSchema({ id: text, time: text }),
] }) };

type RuntimeRule = [
  code: string, summary: string, reason: string, fix: string, subject: string,
  parameters: Record<string, RuleSchema>, field: string | null,
];
const definitions: RuntimeRule[] = [
  ["SCHEDULE-001", "The declared schedule assembly file must exist.",
    "Scheduled jobs have an owned source entry for assembly and inspection.",
    "Create the declared schedule-jobs.ts assembly file.", "source-code", file, "entry.file"],
  ["SCHEDULE-002", "The designated bootstrap must invoke the declared schedule entry.",
    "A source file or import alone does not start scheduled jobs.",
    "Call the declared schedule entry from the configured bootstrap.", "api-call", startup, "bootstrap"],
  ["SCHEDULE-003", "Recognized scheduled job registration must belong to the schedule assembly file.",
    "Central scheduling ownership keeps a consistent place to inspect job lifecycle.",
    "Move the scheduling call into the declared schedule assembly file and consume the module handler through its index.", "responsibility-location", file, "entry.file"],
  ["SCHEDULE-004", "A recognized scheduled job must use its declared module handler.",
    "The configured identity links each job to the business module responsible for its behavior.",
    "Pass the declared named handler from its module public entry.", "api-call", handlers, "jobs"],
  ["SCHEDULE-005", "A recognized scheduled job must use its declared interval or local time.",
    "The job's execution cadence is an explicit application decision.",
    "Set the schedule to the declared interval or local time.", "api-call", schedules, "jobs"],
  ["SCHEDULE-006", "A scheduled job identifier must be registered at most once in the designated startup.",
    "Repeated registration of the same job starts overlapping schedules.",
    "Remove the repeated registration or repeated invocation of the schedule entry.", "api-call", startup, "bootstrap"],
  ["SCHEDULE-007", "Recognized scheduled job registration requires an explicit schedule declaration.",
    "The owning application's configuration establishes the job lifecycle rules.",
    "Enable the schedule option for the owning server and declare the entry and jobs.", "api-call", {}, null],
  ["SCHEDULE-008", "Each declared scheduled job must be registered in the schedule assembly entry.",
    "A job declaration alone does not provide a registration.",
    "Add the declared job to schedule-jobs.ts using the scheduler contract.", "api-call", identities, "jobs"],
  ["SCHEDULE-009", "Every recognized scheduled job in the assembly entry must have a declaration.",
    "An explicit list of jobs is necessary to review the intended schedule and handler.",
    "Declare the recognized job with its handler and schedule in the owning server configuration.", "api-call", identities, "jobs"],
  ["SCHEDULE-010", "A recognized local-time job must use its declared time zone.",
    "The same wall-clock time refers to different instants in different zones.",
    "Pass the declared IANA time zone with the local schedule time.", "api-call", { timeZones: array(closedParametersSchema({ id: text, timeZone: text })) }, "jobs"],
  ["SCHEDULE-011", "The declared schedule bootstrap file must exist.",
    "The schedule lifecycle needs a designated source entry for the hosting process.",
    "Create the configured schedule bootstrap in the application bootstrap directory.", "source-code", file, "bootstrap.file"],
  ["WORKER-001", "The declared worker assembly file must exist.",
    "Worker registration has an owned source entry for assembly and inspection.",
    "Create the declared start-workers.ts assembly file.", "source-code", file, "entry.file"],
  ["WORKER-002", "The designated bootstrap must invoke the declared worker entry.",
    "Declaring consumers or importing their registration file does not start them.",
    "Call the declared worker entry from the configured worker bootstrap.", "api-call", startup, "bootstrap"],
  ["WORKER-003", "Recognized worker registration must belong to the worker assembly file.",
    "Applications need one owned place to review worker bindings for the designated startup.",
    "Move the registration into start-workers.ts and consume the module handler through its index.", "responsibility-location", file, "entry.file"],
  ["WORKER-004", "A recognized worker must use its declared module handler.",
    "The consumer's binding names the business module responsible for handling its messages.",
    "Pass the consumer's declared handler from the owning module's public entry to the worker registry.", "api-call", handlers, "consumers"],
  ["WORKER-005", "A recognized worker must receive from its declared logical queue.",
    "Worker bindings refer to the application's logical queue identities, independent of adapters.",
    "Pass the queue identity declared for the worker.", "api-call", { queues: array(closedParametersSchema({ id: text, queue: text })) }, "consumers"],
  ["WORKER-006", "A worker identifier must be registered at most once in the designated startup.",
    "Duplicate registrations obscure consumer identity independently of how many worker instances consume the queue.",
    "Remove the repeated worker registration or repeated invocation of the worker entry.", "api-call", startup, "bootstrap"],
  ["WORKER-007", "Recognized worker registration requires an explicit worker declaration.",
    "The owning application's configuration establishes worker lifecycle rules.",
    "Enable the worker option for the owning server and declare its queues and consumers.", "api-call", {}, null],
  ["WORKER-008", "Each declared worker must be registered in the worker assembly entry.",
    "A worker declaration describes the binding and needs a corresponding source registration.",
    "Add the declared worker to start-workers.ts using the worker registry contract.", "api-call", identities, "consumers"],
  ["WORKER-009", "Every recognized worker in the assembly entry must have a declaration.",
    "The owning application can only review the intended binding of a declared consumer.",
    "Declare the recognized worker with its queue and handler in the owning server configuration.", "api-call", identities, "consumers"],
  ["WORKER-010", "Queue technology dependencies must belong to adapters or wiring roles.",
    "Business logic communicates through an application port so queue technology can be replaced.",
    "Use an application port in business code and place the queue dependency in a concrete adapter or wiring role.", "dependency-edge", { libraries: array(text) }, "libraries"],
  ["WORKER-011", "The declared worker bootstrap file must exist.",
    "A separate worker process needs a designated source entry for startup and shutdown.",
    "Create the configured worker bootstrap in the application bootstrap directory.", "source-code", file, "bootstrap.file"],
  ["WORKER-012", "The declared custom worker adapter file must exist.",
    "A selected custom implementation needs an owned source module.",
    "Create the adapter file named in the worker configuration.", "source-code", file, "adapter.file"],
  ["WORKER-013", "Worker startup must receive the declared custom adapter.",
    "The named adapter choice must reach the runtime registration boundary.",
    "Pass the result of the declared custom adapter factory to the worker entry.", "dependency-edge", { adapter: closedParametersSchema(entry) }, "adapter"],
];

export const serverRuntimeMessages = Object.fromEntries<RuleDefinition>(definitions.map(([
  code, summary, reason, fix, subject, parameters, field,
]) => {
  const mechanism = code.startsWith("SCHEDULE-") ? "schedule" : "workers";
  const configPath = `applications.<id>.architecture.extensions.${mechanism}`;
  return [code, defineMessage({
    code, summary, reason, fix, subject,
    capability: `architecture.server.${code.toLowerCase()}`,
    certainty: subject === "source-code" ? "deterministic" : "static-approximation",
    parametersSchema: closedParametersSchema(parameters),
    configuration: {
      architecture: { status: "unmapped", effects: [], reason: "Server runtime requirements are mapped in the shared server activation catalog outside the client spatial projection." },
      inputs: [
        { path: configPath, role: "requirement-activation", description: field
          ? "Selects the mechanism and activates its scoped requirements."
          : "An absent declaration selects the control for recognized undeclared registration." },
        ...(field ? [{ path: `${configPath}.${field}`, role: "checker-facts", description: "Provides the declared parameter values for this requirement." }] : []),
        { path: `serverRuntime.${mechanism}`, role: "checker-facts", description: "Observed application files and bounded source bindings; dynamic or obscured facts can produce unknown evidence." },
      ],
    },
    details: ["Static analysis observes source files and recognized declarations and calls in the owning Node application. The behavior of an adapter, task execution, message delivery and process shutdown require runtime tests."],
    executors: [{ provider: "monoatlas", integration: "native", rule: "server-architecture", file: "src/features/analysis/composition/workspace-server-analysis.js" }],
  })];
}));
