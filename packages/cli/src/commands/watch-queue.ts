/** At most one refresh runs. Changes arriving during it share one trailing refresh. */
export function createWatchQueue({ refresh, write, supersede }: { supersede?: () => void; refresh: () => Promise<unknown>; write: (message: string) => void }): { start(): void; change(path: string): void; stop(): void } {
  const changed = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  let ready = false;
  let running = false;
  let stopped = false;

  async function drain() {
    if (stopped || running || !ready || timer) return;
    running = true;
    ready = false;
    write("[watch] refresh started.");
    try { await refresh(); }
    catch (error) { write(`[watch] refresh failed: ${error instanceof Error ? error.message : String(error)}`); }
    finally {
      running = false;
      if (ready) void drain();
    }
  }

  function flush() {
    timer = undefined;
    if (running) supersede?.();
    const count = changed.size;
    changed.clear();
    ready = true;
    write(`[watch] detected ${count} new change${count === 1 ? "" : "s"}` +
      ` (distinct paths).${running ? " Refresh queued." : ""}`);
    void drain();
  }

  return {
    start() {
      ready = true;
      void drain();
    },
    change(relativePath: string) {
      if (stopped) return;
      changed.add(relativePath);
      clearTimeout(timer);
      timer = setTimeout(flush, 300);
    },
    stop() {
      stopped = true;
      ready = false;
      clearTimeout(timer);
      changed.clear();
    },
  };
}
