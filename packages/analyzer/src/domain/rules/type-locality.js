/** Evaluate locality from recognized type facts, independently of AST/provider details. */
export function evaluateTypeLocality({ dedicated, publicContract, portContract, consumerCount, externalConsumerCount }) {
  if (publicContract) return dedicated ? null : "TYPE-001";
  if (externalConsumerCount === 0) return "TYPE-003";
  if (dedicated && externalConsumerCount >= 2) return null;
  if (!dedicated && consumerCount >= 2) return "TYPE-001";
  return portContract ? null : "TYPE-004";
}
