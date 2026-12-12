import styles from "@explorer/shared/ui/components/border-beam.module.css";

import type { CSSProperties, ReactElement } from "react";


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
  return <span aria-hidden="true" className={`${styles.borderBeam} ${className}`} data-testid="border-beam" style={style} />;
}
