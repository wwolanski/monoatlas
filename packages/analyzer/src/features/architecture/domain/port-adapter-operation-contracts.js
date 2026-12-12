export const portAdapterOperationBoundaries = Object.freeze({
  "API-011": "feature.ports-in-dir",
  "API-012": "feature.public-entry",
});

export function evaluatePortAdapterOperationContracts({ inboundContracts = [], publicSignatures = [] } = {}) {
  const findings = [];
  const unknown = [];
  for (const { symbol, operations, implementations, usedAsResult, usedByInboundAdapter } of inboundContracts) {
    if (usedAsResult && !usedByInboundAdapter && !implementations.length) continue;
    if (implementations.some(({ operation }) => operation === undefined)) continue;
    const implemented = new Set(implementations.map(({ operation }) => operation));
    for (const operation of operations) {
      if (implemented.has(operation)) continue;
      const contract = operation === null ? symbol.name : `${symbol.name}['${operation}']`;
      const { file: path, line, column } = symbol.location;
      findings.push({
        ruleId: "API-011", path, line, column, owner: symbol.owner, port: symbol.name, operation,
        details: `Inbound operation ${contract} has no explicitly typed implementation in its application's layer.`,
      });
    }
  }
  for (const signature of publicSignatures) {
    const { owner, name, location: { file: path, line, column }, ports = [], unknown: reason } = signature;
    if (ports.length) findings.push({
      ruleId: "API-012", path, line, column, owner, export: name, ports,
      details: `Public operation '${name}' exposes the provider's outbound port types (${ports.join(", ")}).`,
    });
    if (reason) unknown.push({ ruleId: "API-012", file: path, line, column, owner, export: name, reason });
  }
  return { findings, unknown };
}
