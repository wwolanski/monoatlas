/*
 * @scenario-id monoatlas-view-state-draft-and-refresh
 * @targets application:web
 * @scenario distinguishes editable drafts and last-good results from redundant state mirrors
 * @flow Edit, cancel and commit a draft; refresh a selection and change its owner and revision while requests are pending.
 * @expect Cancellation never writes, commit writes once, refresh keeps the current selection, and stale context results are never displayed.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { describe, expect, it, vi } from "vitest";

function Editor({ value, onChange }: { value: string; onChange: Dispatch<SetStateAction<string>> }) {
  return <label>Draft<input value={value} onChange={(event) => onChange(event.target.value)} /></label>;
}
function DraftFixture({ source, commit }: { source: string; commit: (value: string) => void }) {
  const [draft, setDraft] = useState(source);
  return <section>
    <Editor value={draft} onChange={setDraft} />
    <button onClick={() => setDraft(source)}>Cancel</button>
    <button onClick={() => commit(draft)}>Commit</button>
  </section>;
}

type Selection = { owner: string; revision: string; value: string };
type Request = (owner: string, revision: string) => Promise<string>;
function RefreshFixture({ owner, revision, request }: { owner: string; revision: string; request: Request }) {
  const [refresh, setRefresh] = useState(0);
  const [lastGood, setLastGood] = useState<Selection | null>(null);
  useEffect(() => {
    let active = true;
    void request(owner, revision).then((value) => {
      if (active) setLastGood({ owner, revision, value });
    });
    return () => { active = false; };
  }, [owner, revision, refresh, request]);
  const visible = lastGood?.owner === owner && lastGood.revision === revision ? lastGood.value : "No current selection";
  return <section><output aria-label="Current selection">{visible}</output>
    <button onClick={() => setRefresh((count) => count + 1)}>Refresh</button></section>;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

async function respond(result: ReturnType<typeof deferred<string>>, value: string) {
  await act(async () => {
    result.resolve(value);
    await result.promise;
  });
}

describe("view state ownership examples", () => {
  it("keeps draft edits local on cancel and commits the next edit exactly once", () => {
    let stored = "Original";
    const commit = vi.fn((value: string) => { stored = value; });
    render(<DraftFixture source={stored} commit={commit} />);
    const input = screen.getByRole("textbox", { name: "Draft" });
    fireEvent.change(input, { target: { value: "Cancelled edit" } });
    expect(stored).toBe("Original");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(input).toHaveValue("Original");
    expect(stored).toBe("Original");
    expect(commit).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "Accepted edit" } });
    expect(stored).toBe("Original");
    fireEvent.click(screen.getByRole("button", { name: "Commit" }));
    expect(commit).toHaveBeenCalledExactlyOnceWith("Accepted edit");
    expect(stored).toBe("Accepted edit");
  });

  it("retains selection during refresh but rejects results from old owners and revisions", async () => {
    const first = deferred<string>();
    const refreshing = deferred<string>();
    const newOwner = deferred<string>();
    const oldRevisionRefresh = deferred<string>();
    const newRevision = deferred<string>();
    const request = vi.fn<Request>()
      .mockReturnValueOnce(first.promise).mockReturnValueOnce(refreshing.promise)
      .mockReturnValueOnce(newOwner.promise).mockReturnValueOnce(oldRevisionRefresh.promise).mockReturnValueOnce(newRevision.promise);
    const { rerender } = render(<RefreshFixture owner="account-a" revision="r1" request={request} />);
    await respond(first, "Selection A");
    expect(screen.getByLabelText("Current selection")).toHaveTextContent("Selection A");
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(screen.getByLabelText("Current selection")).toHaveTextContent("Selection A");
    expect(request).toHaveBeenLastCalledWith("account-a", "r1");
    rerender(<RefreshFixture owner="account-b" revision="r1" request={request} />);
    expect(screen.getByLabelText("Current selection")).toHaveTextContent("No current selection");
    await respond(refreshing, "Stale account A");
    expect(screen.getByLabelText("Current selection")).toHaveTextContent("No current selection");
    await respond(newOwner, "Selection B");
    expect(screen.getByLabelText("Current selection")).toHaveTextContent("Selection B");
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(screen.getByLabelText("Current selection")).toHaveTextContent("Selection B");
    rerender(<RefreshFixture owner="account-b" revision="r2" request={request} />);
    expect(screen.getByLabelText("Current selection")).toHaveTextContent("No current selection");
    expect(request).toHaveBeenLastCalledWith("account-b", "r2");
    await respond(oldRevisionRefresh, "Stale revision 1");
    expect(screen.getByLabelText("Current selection")).toHaveTextContent("No current selection");
    await respond(newRevision, "Selection B revision 2");
    expect(screen.getByLabelText("Current selection")).toHaveTextContent("Selection B revision 2");
  });
});
