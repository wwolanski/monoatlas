import { compareArchitectureTransitions, createSeedDesign } from "@monoatlas/analyzer/architecture";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ContractTransitionGuidance } from "@explorer/features/contract-changes/ui/components/contract-transition-guidance.js";

import type { ArchitectureInput, SeedDesign } from "@monoatlas/analyzer/architecture";

function design(architecture: ArchitectureInput): SeedDesign {
  return createSeedDesign({ featureNames: ["orders"], architecture });
}

function comparisons(beforeArchitecture: ArchitectureInput, afterArchitecture: ArchitectureInput) {
  const before = design(beforeArchitecture);
  const after = design(afterArchitecture);
  const contract = (projection: SeedDesign, architecture: ArchitectureInput) => ({
    architecture,
    applications: projection.applications,
    paths: projection.paths,
    scaffolding: { version: 1, selection: projection.selection },
  });
  return compareArchitectureTransitions({ before: contract(before, beforeArchitecture), after: contract(after, afterArchitecture), featureNames: ["orders"] });
}

describe("contract transition guidance", () => {
  it("renders actual shared port and global-style transition comparisons as design-only guidance", () => {
    const ports = comparisons(
      { features: { orders: { extensions: { "ports-and-adapters": false } } } },
      { features: { orders: { extensions: { "ports-and-adapters": true } } } },
    ).filter(({ contractTransition }) => contractTransition?.id === "ports-and-adapters");
    const styleActivation = comparisons(
      { extensions: { "global-styles": false } },
      { extensions: { "global-styles": true }, decisions: { "global-style-organization": "split" } },
    ).filter(({ contractTransition }) => contractTransition?.id === "global-styles");
    const styleOrganization = comparisons(
      { decisions: { "global-style-organization": "split" } },
      { decisions: { "global-style-organization": "single-file" } },
    ).filter(({ contractTransition }) => contractTransition?.id === "global-styles");
    const transitions = [...ports, ...styleActivation, ...styleOrganization];

    expect(ports[0]?.scope.feature).toBe("orders");
    expect(styleActivation[0]?.scope.kind).toBe("repository");
    expect(styleOrganization[0]?.contractTransition?.analysis).toBe("not-run");
    expect(transitions).toHaveLength(3);

    render(<ContractTransitionGuidance transitions={transitions} />);

    expect(screen.getByRole("region", { name: "Architecture transition guidance" })).toBeInTheDocument();
    expect(screen.getByText("Ports and adapters")).toBeInTheDocument();
    expect(screen.getAllByText("Global styles")).toHaveLength(2);
    expect(screen.getByText("define-application-ports")).toBeInTheDocument();
    expect(screen.getAllByText("review-global-style-ownership")).toHaveLength(2);
    expect(screen.getAllByText(/Repository analysis has not run/)).toHaveLength(1);
    expect(screen.getAllByText(/no files were moved or changed by this preview/i)).toHaveLength(3);
  });

  it("renders nothing when the shared comparison has no supported transition", () => {
    const result = render(<ContractTransitionGuidance transitions={comparisons({}, {})} />);
    expect(result.container).toBeEmptyDOMElement();
  });
});
