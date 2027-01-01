import type { RepositoryOwner, ServerArchitectureConfig, ServerJobSchedule } from "#src/features/architecture/domain/repository-model.types.js";
import { resolveServerLocation, serverPathInside } from "#src/features/architecture/domain/server-architecture.js";

interface Application {
  id: string; root: string; paths: { source: string }; owner: RepositoryOwner;
  roles: Readonly<Record<string, string>>; units: readonly {id: string; path: string}[];
  architecture: ServerArchitectureConfig;
}
interface Site { path: string; line?: number; column?: number }
interface Origin { path: string | null; export: string | null }
interface Registration extends Site {
  id?: unknown; customRecurringClock?: boolean; conditional?: boolean; inConfiguredEntry?: boolean;
  invocations?: number; handlerResolution?: string; handler?: Origin | null;
  schedule?: Record<string, unknown> | null; queue?: unknown;
}
interface Observation {
  registrations: readonly Registration[]; incomplete?: readonly (Site & {fields: readonly string[]})[];
  startup?: string; startupCalls?: number; entry?: string; entryConditional?: boolean;
  adapterBindings?: readonly (Site & {adapterResolution?: string; adapter?: Origin | null})[];
}
interface Graph {
  edges?: readonly (Site & {specifier?: string | null; packageName?: string | null; testOnly?: boolean})[];
  unknown?: readonly (Partial<Site> & {file?: string; specifier?: string | null})[];
}
interface RuntimeOptions {
  application: Application;
  facts: {schedule: Observation; workers: Observation; files: readonly string[]};
  graph?: Graph;
  ignored?: readonly string[];
}
type Report = (rule: string, site: Site, reason: string) => void;

const mechanisms = [
  { key: "schedule", prefix: "SCHEDULE", declarations: "jobs", value: "schedule", name: "scheduled job" },
  { key: "workers", prefix: "WORKER", declarations: "consumers", value: "queue", name: "worker" },
] as const;
const queuePackages = ["bull", "bullmq"];
const inApp = (app: Application, path: string) => app.root === "." ? path : `${app.root}/${path}`;
const code = ({ prefix }: {prefix: string}, number: number) => `${prefix}-${String(number).padStart(3, "0")}`;
export const serverRuntimeRuleIds = Object.freeze(mechanisms.flatMap((mechanism) =>
  Array.from({ length: mechanism.key === "schedule" ? 11 : 13 }, (_, index) => code(mechanism, index + 1))));

interface RuntimeApplication {
    ruleId: string; paths: string[]; activation: string; parameters: object; filePresence: boolean;
    module: "schedule" | "workers"; affects: string[]; repositoryOwner: RepositoryOwner;
    repositoryScope: {kind: "application"; applicationId: string};
}

export function serverRuntimeRuleApplications(app: Application): RuntimeApplication[] {
  const rows: RuntimeApplication[] = [];
  const source = app.paths.source;
  for (const mechanism of mechanisms) {
    const config = app.architecture[mechanism.key];
    const add = (number: number, paths: string[], activation: string, parameters: object, filePresence = false) => rows.push({
      ruleId: code(mechanism, number), paths, activation, parameters, filePresence, module: mechanism.key,
      affects: number === 10 && mechanism.key === "workers"
        ? Object.keys(app.roles)
        : number === 2 || number === 6 || number === 13 ? ["app-bootstrap", "app-assembly"]
          : number === 11 ? ["app-bootstrap"] : ["app-assembly"],
      repositoryOwner: app.owner,
      repositoryScope: { kind: "application", applicationId: app.id },
    });
    if (!config) {
      add(7, [source], `${mechanism.key}-inactive`, {});
      continue;
    }
    const entry = inApp(app, config.entry.file);
    const bootstrap = inApp(app, config.bootstrap.file);
    const entryPaths = [entry];
    const declarations = ("jobs" in config ? config.jobs : config.consumers);
    const selected = mechanism.key;
    add(1, entryPaths, selected, { file: config.entry.file }, true);
    add(2, [entry, bootstrap], selected, { entry: config.entry, bootstrap: config.bootstrap });
    add(3, [source], selected, { file: config.entry.file });
    add(6, [entry, bootstrap], selected, { entry: config.entry, bootstrap: config.bootstrap });
    add(9, entryPaths, selected, { ids: declarations.map(({ id }) => id) });
    add(11, [bootstrap], selected, { file: config.bootstrap.file }, true);
    if (declarations.length) {
      add(4, entryPaths, selected, { handlers: declarations.map(({ id, handler }) => ({ id, ...handler })) });
      add(5, entryPaths, selected, "jobs" in config ? { schedules: config.jobs.map(({ id, schedule }) =>
        ({ id, ...("everyMs" in schedule ? { everyMs: schedule.everyMs } : { time: schedule.time }) })) } :
        { queues: config.consumers.map(({ id, queue }) => ({ id, queue })) });
      add(8, entryPaths, selected, { ids: declarations.map(({ id }) => id) });
    }
    if ("jobs" in config) {
      const timeZones = config.jobs.flatMap(({ id, schedule }) =>
        "timeZone" in schedule ? [{ id, timeZone: schedule.timeZone }] : []);
      if (timeZones.length) add(10, entryPaths, selected, { timeZones });
    } else {
      add(10, [source], selected, { libraries: [...new Set([...queuePackages, ...config.libraries])].sort() });
      if (config.adapter.kind === "custom") {
        add(12, [inApp(app, config.adapter.file)], selected, { file: config.adapter.file }, true);
        add(13, [entry, bootstrap], selected, { adapter: { file: config.adapter.file, export: config.adapter.export } });
      }
    }
  }
  return rows;
}

function sameOrigin(fact: Origin, expected: Origin) {
  return fact.path === expected.path && fact.export === expected.export;
}

function scheduleTimingMatches(fact: Record<string, unknown>, expected: ServerJobSchedule) {
  return "everyMs" in expected
    ? fact.everyMs === expected.everyMs && !Object.hasOwn(fact, "time")
    : fact.time === expected.time && !Object.hasOwn(fact, "everyMs");
}

function queueDependencyFindings(app: Application, graph: Graph | undefined, add: Report, uncertain: Report) {
  const libraries = [...queuePackages, ...app.architecture.workers!.libraries];
  for (const edge of graph?.edges ?? []) {
    if (edge.testOnly || !serverPathInside(app.paths.source, edge.path)) continue;
    const name = edge.specifier ?? edge.packageName;
    if (!libraries.some((library) => name === library || name?.startsWith(`${library}/`))) continue;
    const location = resolveServerLocation(app, edge.path);
    if (location.isAdapter || ["app-bootstrap", "app-assembly", "app-plugins", "composition"].includes(location.role ?? "")) continue;
    add("WORKER-010", edge, `Queue library ${name} is used outside an adapter or a wiring role.`);
  }
  for (const edge of graph?.unknown ?? []) {
    const file = edge.path ?? edge.file;
    if (!file || !serverPathInside(app.paths.source, file) || edge.specifier) continue;
    const location = resolveServerLocation(app, file);
    if (location.isAdapter || ["app-bootstrap", "app-assembly", "app-plugins", "composition"].includes(location.role ?? "")) continue;
    uncertain("WORKER-010", { ...edge, path: file }, "An unresolved dynamic dependency could refer to a configured queue library.");
  }
}

/** Apply atomic requirements to observed facts. A missing observation is distinct from a proven mismatch. */
export function evaluateServerRuntime({ application: app, facts, graph, ignored = [] }: RuntimeOptions): { findings: (Site & { ruleId: string; details: string; })[]; unknown: (Site & { ruleId: string; reason: string; })[]; } {
  const findings: (Site & { ruleId: string; details: string })[] = [];
  const unknown: (Site & { ruleId: string; reason: string })[] = [];
  const files = new Set(facts.files);
  const isIgnored = new Set(ignored);
  const add: Report = (ruleId, location, details) => findings.push({ ruleId, path: location.path,
    line: location.line, column: location.column, details });
  const uncertain: Report = (ruleId, location, reason) => unknown.push({ ruleId, path: location.path,
    line: location.line, column: location.column, reason });

  for (const mechanism of mechanisms) {
    const id = (number: number) => code(mechanism, number);
    const config = app.architecture[mechanism.key];
    const observed = facts[mechanism.key];
    const registrations = observed.registrations;
    const incomplete = observed.incomplete ?? [];
    if (!config) {
      for (const registration of registrations) {
        add(id(7), registration, `A ${mechanism.name} is registered without selecting this mechanism for ${app.id}.`);
      }
      continue;
    }

    const entry = { path: inApp(app, config.entry.file) };
    const bootstrap = { path: inApp(app, config.bootstrap.file) };
    const required: [number, Site][] = [[1, entry], [11, bootstrap]];
    if ("adapter" in config && config.adapter.kind === "custom") {
      required.push([12, { path: inApp(app, config.adapter.file) }]);
    }
    for (const [number, location] of required) {
      if (isIgnored.has(location.path)) uncertain(id(number), location, "The configured source file is ignored.");
      else if (!files.has(location.path)) add(id(number), location, `The configured file ${location.path} is missing.`);
    }

    if (observed.startup === "missing" && files.has(entry.path) && files.has(bootstrap.path)) {
      add(id(2), bootstrap, `The designated bootstrap does not call ${config.entry.export} from ${entry.path}.`);
    } else if (observed.startup !== "verified") {
      uncertain(id(2), bootstrap, `A reachable call to ${config.entry.export} from the configured bootstrap could not be established.`);
    }

    for (const registration of registrations) {
      if (registration.path !== entry.path) add(id(3), registration, `Register the ${mechanism.name} in ${entry.path}.`);
    }

    const declarations = "jobs" in config ? config.jobs : config.consumers;
    const expected = new Map<string, (typeof declarations)[number]>(declarations.map((row) => [row.id, row]));
    // Keep an explicit unexpected task independently actionable even when its
    // assembly location already violates SCHEDULE-003.
    if (mechanism.key === "schedule") for (const registration of registrations) {
      if (registration.customRecurringClock || registration.path === entry.path || typeof registration.id !== "string") continue;
      if (!expected.has(registration.id)) add(id(9), registration,
        `${registration.id} has no ${mechanism.name} declaration in this application.`);
    }
    const count = new Map<string, number>();
    const conditionalIds = new Set<string>();
    // A clock with lifecycle evidence establishes placement, not scheduler job identity.
    const local = registrations.filter(({ path, inConfiguredEntry, customRecurringClock }) =>
      !customRecurringClock && path === entry.path && inConfiguredEntry !== false);
    const entryIncomplete = incomplete.filter(({ path }) => path === entry.path);
    const incompleteIds = entryIncomplete.some(({ fields }) => fields.includes("id") || fields.includes("registration"));
    const problems = new Map(entryIncomplete.map((item) => [`${item.path}:${item.line}:${item.column}`, item.fields]));
    const unknownField = (row: Site, field: string) => (problems.get(`${row.path}:${row.line}:${row.column}`) ?? []).includes(field);
    const hasTimeZones = [...expected.values()].some((row) => "schedule" in row && "timeZone" in row.schedule);
    const evaluateRegistration = (row: Registration) => {
      if (typeof row.id !== "string") {
        uncertain(id(6), row, "The registration identifier could not be resolved.");
        uncertain(id(9), row, "The registration identifier could not be matched to the configuration.");
        return;
      }
      const preceding = count.get(row.id) ?? 0;
      if (row.conditional === true) {
        conditionalIds.add(row.id);
        uncertain(id(6), row, `The execution count of ${row.id} depends on runtime control flow.`);
      } else {
        const invocations = row.invocations ?? 1;
        count.set(row.id, preceding + invocations);
        if (preceding || invocations > 1) add(id(6), row, `${row.id} is registered more than once in ${entry.path}.`);
      }
      const declared = expected.get(row.id);
      if (!declared) {
        add(id(9), row, `${row.id} has no ${mechanism.name} declaration in this application.`);
        return;
      }
      const unit = app.units.find(({ id }) => id === declared.handler.module);
      if (!unit) { uncertain(id(4), row, "The configured handler module is unavailable."); return; }
      const expectedHandler = { path: `${unit.path}/${app.architecture.entries.public}`, export: declared.handler.export };
      if (["missing", "not-callable"].includes(row.handlerResolution ?? "")) add(id(4), row, `${row.id} must use ${expectedHandler.export} from ${expectedHandler.path}.`);
      else if (!row.handler?.path || !row.handler.export) uncertain(id(4), row, `The handler origin for ${row.id} could not be resolved.`);
      else if (!sameOrigin(row.handler, expectedHandler)) add(id(4), row,
        `${row.id} must use ${expectedHandler.export} from ${expectedHandler.path}.`);

      if ("schedule" in declared) {
        const field = "everyMs" in declared.schedule ? "everyMs" : "time";
        if (!row.schedule || unknownField(row, "schedule") || unknownField(row, field)) {
          uncertain(id(5), row, `The timing of ${row.id} could not be resolved.`);
        } else if (!scheduleTimingMatches(row.schedule, declared.schedule)) {
          const value = "everyMs" in declared.schedule ? declared.schedule.everyMs : declared.schedule.time;
          add(id(5), row, `${row.id} must use ${field === "everyMs" ? `an interval of ${value} ms` : `local time ${value}`}.`);
        }
        if ("timeZone" in declared.schedule) {
          if (!row.schedule || unknownField(row, "schedule") || unknownField(row, "timeZone")) {
            uncertain(id(10), row, `The time zone for ${row.id} could not be resolved.`);
          } else if (row.schedule.timeZone !== declared.schedule.timeZone) {
            add(id(10), row, `${row.id} must use time zone ${declared.schedule.timeZone}.`);
          }
        }
      } else if (row.queue == null) uncertain(id(5), row, `The queue for ${row.id} could not be resolved.`);
      else if (row.queue !== declared.queue) add(id(5), row, `${row.id} must receive from queue ${declared.queue}.`);
    };
    for (const row of local) evaluateRegistration(row);
    if (observed.startup === "verified" && (observed.startupCalls ?? 0) > 1 && count.size) add(id(6), bootstrap, `The bootstrap invokes ${config.entry.export} more than once.`);
    else if (local.length && observed.startup === "unknown") uncertain(id(6), bootstrap, "The number of startup invocations could not be established.");
    if (incompleteIds) {
      uncertain(id(6), entry, "Unresolved registration identifiers prevent checking uniqueness.");
      uncertain(id(9), entry, "Unresolved registration identifiers prevent checking declarations.");
      if (expected.size) {
        uncertain(id(4), entry, "Unresolved registration identifiers prevent checking their handler bindings.");
        uncertain(id(5), entry, "Unresolved registration identifiers prevent checking their declared values.");
      }
      if (hasTimeZones) uncertain(id(10), entry, "Unresolved registration identifiers prevent checking their time zones.");
    }
    if (files.has(entry.path)) for (const row of expected.values()) {
      if (count.has(row.id)) continue;
      if (incompleteIds || conditionalIds.has(row.id) || observed.entry === "unknown" || observed.entryConditional) {
        uncertain(id(8), entry, `Cannot establish registration of ${row.id}.`);
      }
      else add(id(8), entry, `The declared ${mechanism.name} ${row.id} is missing from ${entry.path}.`);
    }

    const evaluateWorkerAdapter = () => {
      if ("adapter" in config) {
        queueDependencyFindings(app, graph, add, uncertain);
        if (config.adapter.kind === "custom" && observed.startup === "verified") {
          const expectedAdapter = { path: inApp(app, config.adapter.file), export: config.adapter.export };
          const bindings = observed.adapterBindings ?? [];
          if (!bindings.length) uncertain(id(13), bootstrap, "The worker registry adapter origin could not be resolved.");
          for (const binding of bindings) {
            if (["missing", "not-callable"].includes(binding.adapterResolution ?? "")) add(id(13), binding,
              `Start workers with ${expectedAdapter.export} from ${expectedAdapter.path}.`);
            else if (!binding.adapter) uncertain(id(13), binding, "The worker registry adapter origin could not be resolved.");
            else if (!sameOrigin(binding.adapter, expectedAdapter)) add(id(13), binding,
              `Start workers with ${expectedAdapter.export} from ${expectedAdapter.path}.`);
          }
        } else if (config.adapter.kind === "custom" && observed.startup === "unknown") {
          uncertain(id(13), bootstrap, "The worker startup call could not be resolved.");
        }
      }
    };
    evaluateWorkerAdapter();
  }
  return { findings, unknown };
}
