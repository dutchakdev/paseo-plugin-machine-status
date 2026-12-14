import type { PluginClientContext } from "@getpaseo/plugin/client";
import type { PillReading } from "../shared/pill";
import { loadStream, REFRESH_MS } from "../shared/load-stream";

// Share one subscription across the host's visible composers. A missing or stalled
// stream resets the snapshot so the existing React Query poll takes over.
export function createLoadStream(client: PluginClientContext) {
  const listeners = new Set<() => void>();
  let value: PillReading | null = null;
  let release: (() => void) | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  function update(next: PillReading | null) {
    value = next;
    for (const notify of listeners) notify();
  }
  function start() {
    if (!loadStream || typeof client.subscribe !== "function") return;
    const current = ++generation;
    const reset = () => {
      if (generation === current) update(null);
    };
    try {
      const subscription = client.subscribe(loadStream, {}, reading => {
        if (generation !== current) return;
        clearTimeout(expiry);
        expiry = setTimeout(reset, REFRESH_MS * 2.5);
        update(reading);
      }, { onClosed: reset });
      release = subscription;
      void subscription.ready.catch(reset);
    } catch { reset(); }
  }
  return {
    snapshot: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (listeners.size === 1) start();
      return () => {
        listeners.delete(listener);
        if (listeners.size) return;
        generation++;
        clearTimeout(expiry);
        release?.();
        release = undefined;
        value = null;
      };
    },
  };
}
