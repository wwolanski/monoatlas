import { describe, expect, it } from "vitest";

import { getChoiceGuide, getChoiceOptionGuide } from "#src/features/architecture/domain/choice-guide.js";
import { architectureDecisionCatalog } from "#src/features/architecture/domain/decisions.js";

describe("architecture choice guides", () => {
  it("provides a guide for every catalog extension and decision", () => {
    const catalogIds = [
      ...Object.keys(architectureDecisionCatalog.extensions),
      ...Object.keys(architectureDecisionCatalog.decisions),
    ].sort();
    const guideIds = Object.keys(architectureDecisionCatalog.extensions)
      .concat(Object.keys(architectureDecisionCatalog.decisions))
      .filter((id) => typeof getChoiceGuide(id) === "string")
      .sort();

    expect(guideIds).toEqual(catalogIds);
    for (const id of catalogIds) {
      expect(getChoiceGuide(id)!.length).toBeGreaterThan(0);
    }
  });

  it("returns undefined for unknown choices", () => {
    expect(getChoiceGuide("custom-choice")).toBeUndefined();
  });

  it("provides a plain-language guide for every option of every decision", () => {
    const decisions = architectureDecisionCatalog.decisions;

    expect(Object.keys(decisions)).toHaveLength(30);
    for (const [id, decision] of Object.entries(decisions)) {
      for (const value of Object.keys(decision.options)) {
        expect(getChoiceOptionGuide(id, value), `${id} ${value}`).toEqual(expect.any(String));
        expect(getChoiceOptionGuide(id, value).length).toBeGreaterThan(0);
      }
    }
  });
});
