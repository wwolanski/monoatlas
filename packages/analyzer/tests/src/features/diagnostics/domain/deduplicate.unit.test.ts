import { describe, expect, it } from "vitest";

import { deduplicateDiagnostics } from "#src/features/diagnostics/domain/deduplicate.js";

const finding = (ruleId: string, file: string, evidence: unknown) => ({ ruleId, location: { file }, evidence });

describe("deduplicateDiagnostics", () => {
  it("deduplicates one public fact reported by multiple scanners while keeping distinct facts", () => {
    const source = finding("STRUCTURE-003", "src/shared/link", { path: "src/shared/link", kind: "symbolic-link" });
    const duplicate = { ...source, provider: { id: "monoatlas", rule: "repository-symlink" } };
    const testLink = finding("STRUCTURE-003", "tests/shared/link", { path: "tests/shared/link", kind: "symbolic-link" });
    const otherRule = finding("TEST-007", "src/shared/link", { path: "src/shared/link", kind: "symbolic-link" });

    expect(deduplicateDiagnostics([source, duplicate, testLink, otherRule]))
      .toEqual([source, testLink, otherRule]);
  });
  it("retains findings when no evidence establishes that they concern the same fact", () => {
    const first = { ruleId: "CUSTOM-001", message: "The first generated contract is stale." };
    const second = { ruleId: "CUSTOM-001", message: "The second generated contract is stale." };
    expect(deduplicateDiagnostics([first, second])).toEqual([first, second]);
  });
});
