import { Callout } from "@radix-ui/themes";
import { CircleAlert, Info, TriangleAlert } from "lucide-react";

import type { ReactElement, ReactNode } from "react";

export function InlineNotice({ tone, children }: { tone: "error" | "warning" | "info"; children: ReactNode }): ReactElement {
  const Icon = tone === "error" ? CircleAlert : tone === "warning" ? TriangleAlert : Info;
  return <Callout.Root size="1" variant="surface" color={tone === "error" ? "red" : tone === "warning" ? "amber" : "blue"} role={tone === "error" ? "alert" : "status"}>
    <Callout.Icon><Icon aria-hidden="true" size={16} strokeWidth={1.8} /></Callout.Icon>
    <Callout.Text>{children}</Callout.Text>
  </Callout.Root>;
}
