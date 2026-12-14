import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";
import { flushSync } from "react-dom";

import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";
import { navigateTreeRows } from "@web/features/architecture-explorer/ui/components/tree/tree-keyboard.js";
import type { ReferenceTreeNode } from "@web/features/architecture-explorer/ui/model/reference-tree.types.js";

const rowHeight = 36;
const overscan = 10;

interface WindowedTreeProps {
  rows: readonly { node: ReferenceTreeNode; depth: number }[];
  paths: readonly string[];
  selected: string;
  style: CSSProperties;
  inspection?: string;
  renderRow: (node: ReferenceTreeNode, depth: number) => ReactElement;
}

export function WindowedTree({ rows, paths, selected, style, inspection, renderRow }: WindowedTreeProps): ReactElement {
  const list = useRef<HTMLUListElement>(null);
  const pendingFocus = useRef<string | null>(null);
  const [focused, setFocused] = useState("");
  const [range, setRange] = useState({ start: 0, end: 40 });
  const indices = useMemo(() => new Map(rows.map(({ node }, index) => [node.path, index])), [rows]);

  useLayoutEffect(() => {
    const tree = list.current;
    const viewport = tree?.parentElement?.parentElement;
    if (!tree || !viewport) return;
    const update = () => {
      // The sticky toolbar and any notices precede the tree in the same scroll area.
      const offset = viewport.getBoundingClientRect().top - tree.getBoundingClientRect().top;
      const start = Math.max(0, Math.floor(offset / rowHeight) - overscan);
      const end = Math.ceil((offset + viewport.clientHeight) / rowHeight) + overscan;
      setRange((current) => current.start === start && current.end === end ? current : { start, end });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    if (tree.parentElement) observer.observe(tree.parentElement);
    // A scrollbar drag can move beyond the buffer in a single frame.
    const scroll = () => flushSync(update);
    viewport.addEventListener("scroll", scroll, { passive: true });
    return () => {
      observer.disconnect();
      viewport.removeEventListener("scroll", scroll);
    };
  }, []);

  useLayoutEffect(() => {
    if (!pendingFocus.current || !list.current) return;
    const button = list.current.querySelector<HTMLButtonElement>(`[data-tree-path="${CSS.escape(pendingFocus.current)}"]`);
    pendingFocus.current = null;
    if (!button) return;
    button.focus({ preventScroll: true });
    const content = list.current.parentElement;
    const viewport = content?.parentElement;
    if (!viewport) return;
    const bounds = button.getBoundingClientRect();
    const top = content.firstElementChild?.getBoundingClientRect().bottom ?? viewport.getBoundingClientRect().top;
    const bottom = viewport.getBoundingClientRect().bottom;
    if (bounds.top < top) viewport.scrollBy(0, bounds.top - top);
    else if (bounds.bottom > bottom) viewport.scrollBy(0, bounds.bottom - bottom);
  }, [focused]);

  // Keep selection and keyboard focus mounted for external reveal and offscreen navigation.
  const visible = new Set<number>();
  const end = Math.min(rows.length, range.end);
  const start = Math.max(0, end - (range.end - range.start));
  for (let i = start; i < end; i++) visible.add(i);
  for (const path of [focused, selected]) {
    const index = indices.get(path);
    if (index !== undefined) visible.add(index);
  }
  return <ul ref={list} className={cx("file-tree")} data-testid="file-tree" aria-label="Repository paths"
    data-inspection-mode={inspection} style={{ ...style, height: rows.length * rowHeight }}
    onFocus={(event) => {
      const row = event.target.closest<HTMLElement>("[data-file-row]");
      setFocused(row?.querySelector<HTMLElement>("[data-tree-path]")?.dataset.treePath ?? "");
    }}
    onKeyDown={(event) => navigateTreeRows(event, paths, (path) => {
      if (!indices.has(path)) return;
      pendingFocus.current = path;
      setFocused(path);
    })}>
    {[...visible].sort((a, b) => a - b).map((index) => {
      const { node, depth } = rows[index];
      return <li key={node.path} className={cx("file-tree-item")} data-testid="file-tree-item"
        aria-setsize={rows.length} aria-posinset={index + 1}
        style={{ position: "absolute", insetInline: 0, top: index * rowHeight, height: rowHeight }}>
        {renderRow(node, depth)}
      </li>;
    })}
  </ul>;
}
