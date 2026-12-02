import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { getRegistryRows } from "@web/features/registry/domain/registry-data.js";
import { useRegistryCatalog } from "@web/features/registry/ui/hooks/use-registry-catalog.js";

describe("registry catalog URL state", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/index.html");
  });

  it("keeps selected rules shareable and restores selection on browser back", async () => {
    const { result } = renderHook(() => useRegistryCatalog());
    const initialSelection = result.current.selectedRow;
    const nextSelection = result.current.filteredRows.find((row) => row.id !== initialSelection?.id);
    expect(initialSelection).toBeDefined();
    expect(nextSelection).toBeDefined();
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("rule")).toBe(initialSelection?.code));

    act(() => result.current.setSelectedId(nextSelection?.id ?? ""));
    expect(new URLSearchParams(window.location.search).get("rule")).toBe(nextSelection?.code);
    window.history.back();

    await waitFor(() => expect(result.current.selectedRow?.id).toBe(initialSelection?.id));
    expect(new URLSearchParams(window.location.search).get("rule")).toBe(initialSelection?.code);
  });

  it("keeps a selected rule out of the search field and restores facet state on reload", async () => {
    const { result, unmount } = renderHook(() => useRegistryCatalog());
    const selected = result.current.rows.find((row) => row.code === "TYPECHECK-001");
    expect(selected).toBeDefined();
    act(() => {
      result.current.setCategory(selected?.directory ?? "");
      result.current.setKind("project-validation");
      result.current.setSeverity("error");
      result.current.setSelectedId(selected?.id ?? "");
    });

    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("rule")).toBe("TYPECHECK-001");
      expect(params.has("q")).toBe(true);
      expect(params.get("q")).toBe("");
      expect(params.get("category")).toBe(selected?.directory);
      expect(params.get("kind")).toBe("project-validation");
      expect(params.get("severity")).toBe("error");
    });
    unmount();

    const reloaded = renderHook(() => useRegistryCatalog());
    expect(reloaded.result.current.query).toBe("");
    expect(reloaded.result.current.selectedRow?.code).toBe("TYPECHECK-001");
    expect(reloaded.result.current.category).toBe(selected?.directory);
    expect(reloaded.result.current.kind).toBe("project-validation");
    expect(reloaded.result.current.severity).toBe("error");
  });

  it("restores a filtered rule and its facets from a shared URL", () => {
    const target = getRegistryRows().find((row) => row.code === "TYPECHECK-001");
    expect(target).toBeDefined();
    window.history.replaceState({}, "", "/index.html?rule=TYPECHECK-001&kind=project-validation&severity=error");

    const { result } = renderHook(() => useRegistryCatalog());

    expect(result.current.query).toBe("TYPECHECK-001");
    expect(result.current.kind).toBe("project-validation");
    expect(result.current.severity).toBe("error");
    expect(result.current.selectedRow?.code).toBe("TYPECHECK-001");
  });
});
