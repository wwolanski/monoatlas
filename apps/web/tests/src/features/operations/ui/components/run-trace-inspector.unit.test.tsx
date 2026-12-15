import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseRunTrace } from "@monoatlas/analyzer/run-events";
import { RunTraceInspector } from "@web/features/operations/ui/components/run-trace-inspector.js";

vi.mock(import("@monoatlas/analyzer/run-events"), () => ({
  runReasons: {},
  parseRunTrace: vi.fn<typeof parseRunTrace>(() => ({
    ok: true as const,
    value: {
      events: [{ apiVersion: "monoatlas.run-event/v1", runId: "run-1", seq: 1, eventId: "e1", elapsedMs: 1,
        origin: "root", type: "BINDING_SELECTED", owner: "api", rule: "RULE-1", applicationId: "app", workId: "work-1", reason: "selected" }],
      final: null,
      gaps: [{ from: 2, to: 3 }],
      truncated: true,
    },
  })),
}));

describe("offline run trace inspector", () => {
  beforeEach(() => vi.clearAllMocks());

  it("parses local history and filters events without a repository connection", async () => {
    const user = userEvent.setup();
    render(<RunTraceInspector />);
    const file = new File(["trace"], "saved.ndjson", { type: "text/plain" });
    Object.defineProperty(file, "arrayBuffer", { value: () => Promise.resolve(new Uint8Array([116, 114, 97, 99, 101]).buffer) });
    await user.upload(screen.getByLabelText("Choose a trace file"), file);

    expect(await screen.findByText("Historical trace: saved.ndjson")).toBeVisible();
    expect(screen.getByText("History gap. Events 2–3 are missing.")).toBeVisible();
    expect(screen.getByText("This trace is incomplete. Trailing records may be missing.")).toBeVisible();
    expect(screen.getByText("No final result is retained. This trace cannot establish a fresh pass.")).toBeVisible();
    expect(screen.getByText(/#1 BINDING_SELECTED/)).toBeVisible();
    await user.type(screen.getByRole("textbox", { name: "Filter saved trace events by rule" }), "RULE-NONE");
    expect(screen.getByText("No events match these filters.")).toBeVisible();
    expect(parseRunTrace).toHaveBeenCalledWith(new Uint8Array([116, 114, 97, 99, 101]));
  });

  it("rejects files over the local 10 MiB limit without parsing them", async () => {
    const user = userEvent.setup();
    render(<RunTraceInspector />);
    await user.upload(screen.getByLabelText("Choose a trace file"), new File([new Uint8Array(10 * 1024 * 1024 + 1)], "large.ndjson"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Trace exceeds the 10 MiB local file limit.");
    expect(parseRunTrace).not.toHaveBeenCalled();
  });
});
