import { rules } from "@explorer/shared/ui/architecture/model/rule-catalog.js";


export function searchRules(query: string, group = "", codes?: readonly string[]): typeof rules {
  const match = query.trim().toLowerCase();
  return rules.filter((rule) => (!group || rule.groupId === group) && (!codes || codes.includes(rule.code)) &&
    [rule.code, rule.summary, rule.group, rule.reason, rule.fix].some((text) => text.toLowerCase().includes(match)));
}
