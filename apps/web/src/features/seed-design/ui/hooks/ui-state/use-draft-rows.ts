import { useState } from "react";

export function useDraftRows<T>(initial: readonly T[]): { rows: { id: number; value: T }[]; add: (value: T) => void; change: (id: number, update: (value: T) => T) => void; remove: (id: number) => void } {
  const [state, setState] = useState(() => {
    let nextId = 0;
    const rows = initial.map((value) => ({ id: nextId++, value }));
    return { rows, nextId };
  });
  const add = (value: T): void => setState((current) => ({
    rows: [...current.rows, { id: current.nextId, value }], nextId: current.nextId + 1,
  }));
  const change = (id: number, update: (value: T) => T): void => setState((current) => ({
    ...current, rows: current.rows.map((row) => row.id === id ? { ...row, value: update(row.value) } : row),
  }));
  const remove = (id: number): void => setState((current) => ({
    ...current, rows: current.rows.filter((row) => row.id !== id),
  }));
  return { rows: state.rows, add, change, remove };
}
