import { isArray } from "#src/features/architecture/domain/array-validation.js";
import { sourceEntry, sourceFile } from "#src/features/architecture/domain/operation-contracts/entry-schema.js";

const identifier = { type: "string", pattern: "^[A-Za-z_$][\\w$]*$" };
const dottedName = { type: "string", pattern: "^[A-Za-z_$][\\w$]*(?:\\.[A-Za-z_$][\\w$]*)*$" };
const nonEmpty = { type: "string", minLength: 1 };

type Location = { line?: number; column?: number };
type ProtocolIssue = { unknown?: never; values: Record<string, string>; line?: number; column?: number };
type ProtocolUnknown = { values?: never; unknown: string; evidence?: object };
type ProtocolResult = ProtocolIssue | ProtocolUnknown;
type RequestEntry = { requestType: string; dispatcher: string };
type DecoderEntry = { requestType: string; operation: string; expectedDecoder: string };
type IpcEntry = { channel: string; variant: string; file: string };
type RequestFacts = {
  variants?: readonly string[];
  handledVariants?: readonly string[];
  unresolvedVariants?: readonly string[];
  unknownReason?: string;
  dispatcherLocation?: Location;
};
type DecoderFacts = {
  unknownReason?: string;
  evidence?: object;
  operationPresent?: boolean;
  dynamicDecoder?: boolean;
  sharedDecoderUnresolved?: boolean;
  actualDecoder?: string;
  decoderLocation?: Location;
};
type IpcFacts = {
  unknownReason?: string;
  evidence?: object;
  methods?: readonly { name: string; location?: Location }[];
  handledMethods?: readonly string[];
  unresolvedMethods?: readonly string[];
  dynamicBridge?: boolean;
  unknownInvocation?: boolean;
  dispatcherLocation?: Location;
};

export const protocolEntrySchemas = Object.freeze({
  "API-017": sourceEntry({
    requestFile: sourceFile,
    requestType: identifier,
    dispatcher: identifier,
    handlerMap: identifier,
  }, ["requestFile", "requestType", "dispatcher"]),
  "API-018": sourceEntry({
    requestFile: sourceFile,
    requestType: identifier,
    dispatcher: identifier,
    operation: nonEmpty,
    expectedDecoder: dottedName,
  }, ["requestFile", "requestType", "dispatcher", "operation", "expectedDecoder"]),
  "API-019": sourceEntry({
    variant: nonEmpty,
    channel: nonEmpty,
    bridgeExport: nonEmpty,
    handlerFile: sourceFile,
    dispatcher: identifier,
  }, ["variant", "channel", "bridgeExport", "handlerFile", "dispatcher"]),
});

const issue = (values: Record<string, string>, location?: Location): ProtocolIssue => ({
  values,
  ...(location?.line ? { line: location.line } : {}),
  ...(location?.column ? { column: location.column } : {}),
});

const unknown = (message: string, evidence?: object): ProtocolUnknown => ({ unknown: message, ...(evidence ? { evidence } : {}) });

function evaluateRequestMapping(entry: RequestEntry, facts: RequestFacts): ProtocolResult[] {
  if (!isArray(facts.variants)) {
    return [unknown(facts.unknownReason ?? `The request union ${entry.requestType} is not a statically closed operation union.`)];
  }
  const mapped = new Set(facts.handledVariants ?? []);
  return facts.variants.flatMap<ProtocolResult>((variant) => {
    if (mapped.has(variant)) return [];
    if (facts.unresolvedVariants?.includes(variant)) {
      return [unknown(`The handler for ${variant} in ${entry.dispatcher} uses unresolved dynamic delegation.`, { variant })];
    }
    return [issue({ dispatcher: entry.dispatcher, variant }, facts.dispatcherLocation)];
  });
}

function evaluateSuccessDecoder(entry: DecoderEntry, facts: DecoderFacts): ProtocolResult[] {
  if (facts.unknownReason) return [unknown(facts.unknownReason, facts.evidence)];
  if (facts.operationPresent !== true) {
    return [unknown(`Operation ${entry.operation} is not a recognized literal variant of ${entry.requestType}.`, { operation: entry.operation })];
  }
  if (facts.dynamicDecoder === true || facts.sharedDecoderUnresolved === true) {
    return [unknown(`The success decoder for ${entry.operation} cannot be resolved statically.`, facts.evidence)];
  }
  if (facts.actualDecoder === entry.expectedDecoder) return [];
  return [issue({
    operation: entry.operation,
    actualDecoder: facts.actualDecoder ?? "<none>",
    expectedDecoder: entry.expectedDecoder,
  }, facts.decoderLocation)];
}

function evaluateIpcReachability(entry: IpcEntry, facts: IpcFacts): ProtocolResult[] {
  if (facts.unknownReason) return [unknown(facts.unknownReason, facts.evidence)];
  const methods = facts.methods;
  if (!isArray(methods)) return [unknown(`Public methods for ${entry.channel} in ${entry.variant} could not be enumerated statically.`)];
  const handled = new Set(facts.handledMethods ?? []);
  const issues: ProtocolResult[] = facts.dynamicBridge === true
    ? [unknown(`Public IPC methods for ${entry.channel} in ${entry.variant} include unresolved exposure or spread syntax.`)] : [];
  if (facts.unknownInvocation === true) {
    issues.push(unknown(`An IPC invoke in ${entry.file} does not expose a static channel and method pair.`));
  }
  issues.push(...methods.flatMap<ProtocolResult>((method) => {
    if (handled.has(method.name)) return [];
    if (facts.unresolvedMethods?.includes(method.name)) {
      return [unknown(`The handler for ${entry.channel}.${method.name} in ${entry.variant} uses unresolved dynamic delegation.`, method)];
    }
    return [issue({ variant: entry.variant, channel: entry.channel, method: method.name }, method.location ?? facts.dispatcherLocation)];
  }));
  return issues;
}

export function evaluateProtocol(ruleId: string, entry: RequestEntry | DecoderEntry | IpcEntry, facts: RequestFacts & DecoderFacts & IpcFacts = {}): ProtocolResult[] {
  if (ruleId === "API-017") return evaluateRequestMapping(entry as RequestEntry, facts);
  if (ruleId === "API-018") return evaluateSuccessDecoder(entry as DecoderEntry, facts);
  if (ruleId === "API-019") return evaluateIpcReachability(entry as IpcEntry, facts);
  return [];
}
