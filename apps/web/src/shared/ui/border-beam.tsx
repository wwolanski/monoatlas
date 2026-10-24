import type { CSSProperties, ReactElement } from "react";

import "@web/shared/ui/border-beam.css";

/** Decorative border adapted from kukla2d. The host needs relative positioning and rounded corners. */
export function BorderBeam({ duration = 4, borderWidth = 3, color, highlightColor, className = "" }: {
  duration?: number;
  borderWidth?: number;
  color?: string;
  highlightColor?: string;
  className?: string;
}): ReactElement {
  const style: CSSProperties & Record<`--border-beam-${string}`, string> = {
    "--border-beam-duration": `${duration}s`,
    "--border-beam-width": `${borderWidth}px`,
    ...(color ? { "--border-beam-color": color } : {}),
    ...(highlightColor ? { "--border-beam-highlight": highlightColor } : {}),
  };
  return <span aria-hidden="true" className={`border-beam ${className}`} style={style} />;
}
