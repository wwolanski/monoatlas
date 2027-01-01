import { getRoleGuide } from "@monoatlas/analyzer/architecture";
import { Tooltip } from "@radix-ui/themes";
import { ArrowUpLeft, ChevronRight } from "lucide-react";

import styles from "@web/features/architecture-explorer/ui/components/inspector/layer-map.module.css";

import type { ArchitectureReferenceNode } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

interface LayerMapProps {
  node: ArchitectureReferenceNode;
  nodes: readonly ArchitectureReferenceNode[];
  onVisit: (node: ArchitectureReferenceNode) => void;
}

export function LayerMap({ node, nodes, onVisit }: LayerMapProps): ReactElement | null {
  const parentPath = node.path.slice(0, node.path.lastIndexOf("/"));
  const feature = node.role === "feature" ? node : nodes.find((other) => other.role === "feature" && other.path === parentPath);
  if (!feature) return null;
  if (node !== feature) return <button type="button" className={styles.up} onClick={() => onVisit(feature)}>
    <ArrowUpLeft size={15} />Back to {feature.path.split("/").at(-1)} layers
  </button>;
  const layers = nodes.filter(({ path, kind }) => kind === "directory" && path.startsWith(feature.path + "/")
    && !path.slice(feature.path.length + 1).includes("/"));
  if (!layers.length) return null;
  return <section className={styles.map} aria-label="Feature layers">
    <h3>Inside this feature <span>{layers.length}</span></h3>
    {layers.map((layer) => {
      const guide = getRoleGuide(layer.role);
      const label = guide.label === "Other" ? layer.path.split("/").at(-1) : guide.label;
      return <Tooltip key={layer.path} side="left" content={guide.label === "Other" ? layer.description : guide.purpose}>
        <button type="button" data-layer={layer.role} onClick={() => onVisit(layer)} aria-label={`Explore ${label} layer`}>
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <path d="M2 14v5q0 1.5 2 2.5l10 5q2 1 4 0l10-5q2-1 2-2.5v-5" fill="currentColor" />
            <path d="M3 16q-2-1.5 0-3L14 7q2-1 4 0l11 6q2 1.5 0 3l-11 5.5q-2 1-4 0Z" fill="currentColor" />
            <path d="M3 16q-2-1.5 0-3L14 7q2-1 4 0l11 6q2 1.5 0 3l-11 5.5q-2 1-4 0Z" fill="white" opacity=".3" />
            <path d="M16 22v5l13-6.2 1-5.8Z" opacity=".13" />
          </svg>
          <strong>{label}</strong>
          <code>{layer.path.split("/").at(-1)}/</code>
          <ChevronRight size={14} />
        </button>
      </Tooltip>;
    })}
  </section>;
}
