/** Evaluate locality from recognized type facts, independently of AST/provider details. */
export function evaluateTypeLocality({ dedicated, publicContract, portContract, consumerCompanion, sharedSignature,
  consumerCount, externalConsumerCount }) {
  if (publicContract) return dedicated ? null : "TYPE-001";
  if (externalConsumerCount === 0) return "TYPE-003";
  if (dedicated && externalConsumerCount >= 2) return null;
  if (!dedicated && consumerCount >= 2) return "TYPE-001";
  return portContract || consumerCompanion || sharedSignature ? null : "TYPE-004";
}

/** Membership does not make a declaration public or justify exporting its name. */
export function sharedTypeSignatureMembers(contracts) {
  const members = new Set();
  for (const contract of contracts) {
    if (!contract.dedicated || (!contract.publicContract && contract.externalConsumerCount < 2)) continue;
    for (const member of contract.signatureMembers) members.add(member);
  }
  return members;
}
