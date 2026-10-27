import type { ReactNode } from "react";

export type RenderRuleReference = (code: string, presentation?: { layout?: "default" | "compact"; muted?: boolean }) => ReactNode;
