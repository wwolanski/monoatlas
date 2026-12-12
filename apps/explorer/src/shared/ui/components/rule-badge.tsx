import { byCode } from "@explorer/shared/ui/architecture/model/rule-catalog.js";
import { Badge } from "@explorer/shared/ui/components/badge.js";

import type { ReactElement } from "react";

const categoryTones: Record<string, string> = {
  architecture: "orange", project: "blue", quality: "amber", relativeImports: "violet", react: "red",
  zustand: "indigo", xstate: "violet", types: "emerald", typescript: "cyan", tests: "pink", vitest: "amber", query: "teal",
};
const familyTones: Record<string, string> = {
  DEAD: "pink", DEPS: "blue", TYPECHECK: "indigo", API: "violet", HTTP: "cyan", SERVER: "blue", STATE: "emerald",
  PURITY: "teal", PLACEMENT: "amber", STYLE: "amber", STRUCTURE: "blue", SCHEDULE: "indigo", WORKER: "teal",
};
const groupTones: Record<string, string> = {
  "module-boundaries": "orange", "module-public-apis": "violet", "ports-and-adapters": "blue",
  "workspaces-and-packages": "blue", "state-and-workflows": "emerald", "presentation-and-styles": "amber",
  "http-and-server-startup": "cyan", "scheduled-jobs": "indigo", "queue-workers": "teal", "system-contracts": "orange",
};

export function GroupDot({ id }: { id: string }): ReactElement {
  return <span aria-hidden="true" className="group-dot" data-tone={groupTones[id] ?? categoryTones[id] ?? "violet"} />;
}

export function RuleBadge({ code }: { code: string }): ReactElement {
  const rule = byCode.get(code);
  const tone = rule && (familyTones[rule.family] ?? categoryTones[rule.category]);
  return <Badge tone={tone} variant="solid"><code>{code}</code></Badge>;
}
