import { useState } from "react";

type Props = { enabled: boolean };

export function Example({ enabled }: Props) {
  if (enabled) useState(0);
  return <div />;
}
