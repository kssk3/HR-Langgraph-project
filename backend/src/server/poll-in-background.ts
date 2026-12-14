export function pollInBackground(work: () => Promise<boolean>, onFailure: () => void, idleMs: number) {
  let stopping = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = Promise.resolve();

  function poll() {
    if (stopping) return;
    pending = work().catch(() => {
      onFailure();
      return false;
    }).then(processed => {
      if (!stopping) timer = setTimeout(poll, processed ? 0 : idleMs);
    });
  }

  poll();
  return async () => {
    stopping = true;
    clearTimeout(timer);
    await pending;
  };
}
