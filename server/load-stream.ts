import type { PillReading } from "../shared/pill";
import { REFRESH_MS } from "../shared/load-stream";

export function streamLoad(signal: AbortSignal, read: () => Promise<PillReading>, push: (reading: PillReading) => Promise<void>) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function stop() {
    stopped = true;
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
  async function sample() {
    if (stopped || signal.aborted) return;
    try {
      const reading = await read();
      if (!stopped) await push(reading);
    } catch { /* Keep the last reading during a transient sampling failure. */ }
    if (!stopped) timer = setTimeout(sample, REFRESH_MS);
  }
  // 0.20 uses signal alone. 0.21 also calls the returned cleanup.
  if (!signal.aborted) {
    signal.addEventListener("abort", stop, { once: true });
    void sample();
  }
  return stop;
}
