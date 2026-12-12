import type { ReactElement, ReactNode } from "react";

export function Badge({ children, tone = "slate", variant = "soft" }: {
  children: ReactNode; tone?: string; variant?: "dot" | "pill" | "solid" | "soft";
}): ReactElement {
  return <span className="badge" data-tone={tone} data-variant={variant}>{children}</span>;
}
