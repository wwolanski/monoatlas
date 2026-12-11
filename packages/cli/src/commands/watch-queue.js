/** At most one refresh runs. Changes arriving during it share one trailing refresh. */
export function createWatchQueue({ refresh, write }) {
  const changed = new Set();
  let timer;
  let ready = false;
  let running = false;
  let stopped = false;

  async function drain() {
    if (stopped || running || !ready || timer) return;
    running = true;
    ready = false;
    write("[watch] refresh started.");
    try { await refresh(); }
    catch (error) { write(`[watch] refresh failed: ${error.message}`); }
    finally {
      running = false;
      if (ready) void drain();
    }
  }

  function flush() {
    timer = undefined;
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
    change(relativePath) {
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
