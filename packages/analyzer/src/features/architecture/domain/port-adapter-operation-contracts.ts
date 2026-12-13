export const portAdapterOperationBoundaries = Object.freeze({
  "API-011": "feature.ports-in-dir",
  "API-012": "feature.public-entry",
});

interface Signature {
  owner?: string;
  name?: string;
  location: { file: string; line?: number; column?: number };
}
interface OperationContracts {
  inboundContracts?: readonly {
    symbol: Signature & { name: string };
    operations: readonly (string | null)[];
    implementations: readonly { operation?: string | null }[];
    usedAsResult?: boolean;
    usedByInboundAdapter?: boolean;
  }[];
  publicSignatures?: readonly (Signature & { ports?: readonly string[]; unknown?: string | null })[];
}
type OperationFinding = {
  ruleId: "API-011" | "API-012";
  path: string;
  line?: number;
  column?: number;
  owner?: string;
  port?: string;
  operation?: string | null;
  export?: string;
  ports?: readonly string[];
  details: string;
};
type OperationUnknown = {
  ruleId: "API-012";
  file: string;
  line?: number;
  column?: number;
  owner?: string;
  export?: string;
  reason: string;
};
type OperationContractEvaluation = { findings: OperationFinding[]; unknown: OperationUnknown[] };

export function evaluatePortAdapterOperationContracts({ inboundContracts = [], publicSignatures = [] }: OperationContracts = {}): OperationContractEvaluation {
  const findings: OperationFinding[] = [];
  const unknown: OperationUnknown[] = [];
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
