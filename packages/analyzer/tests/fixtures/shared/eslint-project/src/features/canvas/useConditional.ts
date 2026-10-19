import { useState } from "react";

type Props = { enabled: boolean };

export function useConditional({ enabled }: Props): boolean {
  if (enabled) useState(0);
  return enabled;
}
