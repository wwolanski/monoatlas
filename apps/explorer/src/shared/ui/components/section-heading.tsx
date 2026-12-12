import { ChevronDownIcon } from "@radix-ui/react-icons";
import { useId, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactElement } from "react";

import styles from "@explorer/shared/ui/components/section-heading.module.css";

interface SectionHeadingProps extends Omit<HTMLAttributes<HTMLElement>, "title" | "children"> {
  title: string;
  description: string;
  instruction?: string;
}

export function SectionHeading({ title, description, instruction, className = "", onKeyDown, ...headerProps }: SectionHeadingProps): ReactElement {
  const descriptionId = useId();
  const instructionRef = useRef<HTMLParagraphElement>(null);
  const descriptionRef = useRef<HTMLParagraphElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useLayoutEffect(() => {
    const element = descriptionRef.current;
    if (!element) return;
    const measure = (): void => {
      const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight);
      const hint = instructionRef.current;
      const hintOverflowing = hint ? hint.scrollHeight > Number.parseFloat(getComputedStyle(hint).lineHeight) * 2 + 1 : false;
      setOverflowing(element.scrollHeight > lineHeight * 2 + 1 || hintOverflowing);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (instructionRef.current) observer.observe(instructionRef.current);
    return () => observer.disconnect();
  }, [description, instruction]);

  const open = expanded && overflowing;
  return <header className={`${styles.heading} ${className}`} {...headerProps} data-expanded={open} data-has-instruction={Boolean(instruction)} onKeyDown={(event) => { if (event.key === "Escape") setExpanded(false); onKeyDown?.(event); }}>
    <div className={styles.surface}>
      <h3 title={title}>{title}</h3>
      <div id={descriptionId}>
        <p className={styles.description} ref={descriptionRef}>{description}</p>
        {instruction && <div className={styles["instruction-slot"]}><p className={styles.instruction} ref={instructionRef}>{instruction}</p></div>}
      </div>
      {overflowing && <button type="button" className={styles.toggle} aria-label={`${open ? "Collapse" : "Expand"} ${title} description`} aria-expanded={open} aria-controls={descriptionId} onClick={() => setExpanded(!open)}><ChevronDownIcon /></button>}
    </div>
  </header>;
}
