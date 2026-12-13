import { describe, expect, it } from "vitest";

import {
  createDiagnostic,
  diagnosticsSummary,
  formatDiagnostic,
} from "#src/features/diagnostics/domain/diagnostic.js";

const baseDiagnostic = {
  ruleId: "QUALITY-001",
  capability: "code.file.lines",
  provider: { id: "monoatlas", rule: "file-lines", version: "1" },
  message: "The file is too large.",
};

describe("diagnostics", () => {
  it("validates and normalizes a diagnostic while preserving its metadata", () => {
    const diagnostic = createDiagnostic({
      ...baseDiagnostic,
      ruleId: " QUALITY-001 ",
      capability: " code.file.lines ",
      severity: "warning",
      certainty: "heuristic",
      location: { file: "src/example.ts", line: 4, column: 2 },
      measured: { value: 1_000, unit: "lines" },
      evidence: { excluded: [] },
      fix: { available: false, automatic: false },
    });

    expect(diagnostic).toMatchObject({
      ruleId: "QUALITY-001",
      capability: "code.file.lines",
      provider: baseDiagnostic.provider,
      severity: "warning",
      certainty: "heuristic",
      location: { file: "src/example.ts", line: 4, column: 2 },
      measured: { value: 1_000, unit: "lines" },
      message: baseDiagnostic.message,
      evidence: { excluded: [] },
      fix: { available: false, automatic: false },
    });
    expect(Object.isFrozen(diagnostic)).toBe(true);
    expect(Object.isFrozen(diagnostic.provider)).toBe(true);
    expect(Object.isFrozen(diagnostic.location)).toBe(true);
    expect(Object.isFrozen(diagnostic.measured)).toBe(true);
    expect(Object.isFrozen(diagnostic.fix)).toBe(true);
  });

  it("rejects missing required fields and unknown enum values", () => {
    expect(() => createDiagnostic({ ...baseDiagnostic, ruleId: " " })).toThrow(
      "ruleId",
    );
    expect(() => createDiagnostic({ ...baseDiagnostic, capability: "" })).toThrow(
      "capability",
    );
    // @ts-expect-error Verify the runtime guard for untyped consumers.
    expect(() => createDiagnostic({ ...baseDiagnostic, provider: {} })).toThrow(
      "provider.id",
    );
    // @ts-expect-error Verify the runtime guard for untyped consumers.
    expect(() => createDiagnostic({ ...baseDiagnostic, severity: "fatal" })).toThrow(
      "Unknown diagnostic severity",
    );
    // @ts-expect-error Verify the runtime guard for untyped consumers.
    expect(() => createDiagnostic({ ...baseDiagnostic, certainty: "guess" })).toThrow(
      "Unknown diagnostic certainty",
    );
    expect(() => createDiagnostic({ ...baseDiagnostic, message: "" })).toThrow(
      "message",
    );
  });

  it("formats location and provider metadata for humans", () => {
    expect(
      formatDiagnostic(
        createDiagnostic({
          ...baseDiagnostic,
          severity: "warning",
          certainty: "heuristic",
          location: { file: "src/example.ts", line: 4, column: 2 },
        }),
      ),
    ).toBe(
      "WARNING QUALITY-001\n" +
        "src/example.ts:4:2\n" +
        "The file is too large.\n" +
        "certainty: heuristic | provider: monoatlas/file-lines",
    );
  });

  it("summarizes errors, warnings, and informational diagnostics", () => {
    const diagnostics = [
      createDiagnostic({ ...baseDiagnostic, severity: "error" }),
      createDiagnostic({ ...baseDiagnostic, severity: "warning" }),
      createDiagnostic({ ...baseDiagnostic, severity: "warning" }),
      createDiagnostic({ ...baseDiagnostic, severity: "info" }),
    ];

    expect(diagnosticsSummary(diagnostics)).toEqual({
      problems: 4,
      errors: 1,
      warnings: 2,
      info: 1,
    });
  });
});
