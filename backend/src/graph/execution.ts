import { AsyncLocalStorage } from 'node:async_hooks';

const execution = new AsyncLocalStorage<AbortSignal>();

export function runWithExecutionSignal<T>(signal: AbortSignal, work: () => Promise<T>) {
  return execution.run(signal, work);
}

export function screeningSignal() {
  const signal = execution.getStore();
  signal?.throwIfAborted();
  return signal;
}
