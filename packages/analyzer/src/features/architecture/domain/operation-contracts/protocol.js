import { sourceEntry, sourceFile } from "#src/features/architecture/domain/operation-contracts/entry-schema.js";

const identifier = { type: "string", pattern: "^[A-Za-z_$][\\w$]*$" };
const dottedName = { type: "string", pattern: "^[A-Za-z_$][\\w$]*(?:\\.[A-Za-z_$][\\w$]*)*$" };
const nonEmpty = { type: "string", minLength: 1 };

export const entrySchemas = Object.freeze({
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

const issue = (values, location) => ({
  values,
  ...(location?.line ? { line: location.line } : {}),
  ...(location?.column ? { column: location.column } : {}),
});

const unknown = (message, evidence) => ({ unknown: message, ...(evidence ? { evidence } : {}) });

function evaluateRequestMapping(entry, facts) {
  if (!Array.isArray(facts.variants)) {
    return [unknown(facts.unknownReason ?? `The request union ${entry.requestType} is not a statically closed operation union.`)];
  }
  const mapped = new Set(facts.handledVariants ?? []);
  return facts.variants.flatMap((variant) => {
    if (mapped.has(variant)) return [];
    if (facts.unresolvedVariants?.includes(variant)) {
      return [unknown(`The handler for ${variant} in ${entry.dispatcher} uses unresolved dynamic delegation.`, { variant })];
    }
    return [issue({ dispatcher: entry.dispatcher, variant }, facts.dispatcherLocation)];
  });
}

function evaluateSuccessDecoder(entry, facts) {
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

function evaluateIpcReachability(entry, facts) {
  if (facts.unknownReason) return [unknown(facts.unknownReason, facts.evidence)];
  const methods = facts.methods;
  if (!Array.isArray(methods)) return [unknown(`Public methods for ${entry.channel} in ${entry.variant} could not be enumerated statically.`)];
  const handled = new Set(facts.handledMethods ?? []);
  const issues = facts.dynamicBridge === true
    ? [unknown(`Public IPC methods for ${entry.channel} in ${entry.variant} include unresolved exposure or spread syntax.`)] : [];
  if (facts.unknownInvocation === true) {
    issues.push(unknown(`An IPC invoke in ${entry.file} does not expose a static channel and method pair.`));
  }
  issues.push(...methods.flatMap((method) => {
    if (handled.has(method.name)) return [];
    if (facts.unresolvedMethods?.includes(method.name)) {
      return [unknown(`The handler for ${entry.channel}.${method.name} in ${entry.variant} uses unresolved dynamic delegation.`, method)];
    }
    return [issue({ variant: entry.variant, channel: entry.channel, method: method.name }, method.location ?? facts.dispatcherLocation)];
  }));
  return issues;
}

export function evaluate(ruleId, entry, facts = {}) {
  if (ruleId === "API-017") return evaluateRequestMapping(entry, facts);
  if (ruleId === "API-018") return evaluateSuccessDecoder(entry, facts);
  if (ruleId === "API-019") return evaluateIpcReachability(entry, facts);
  return [];
}
