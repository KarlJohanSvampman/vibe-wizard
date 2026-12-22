export function scheduleRetriggerableTimeout<K>(
  timers: Map<K, ReturnType<typeof setTimeout>>,
  key: K,
  callback: () => void,
  delayMs: number,
): void {
  const previous = timers.get(key);
  if (previous !== undefined) clearTimeout(previous);

  const timer = setTimeout(() => {
    if (timers.get(key) !== timer) return;
    timers.delete(key);
    callback();
  }, delayMs);
  timers.set(key, timer);
}
