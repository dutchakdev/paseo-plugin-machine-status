import { afterEach, expect, it, vi } from "vitest";
import { streamLoad } from "../server/load-stream";
import { createLoadStream } from "../client/load-stream";
import { REFRESH_MS } from "../shared/load-stream";
import { pillReading } from "../shared/pill";
import type { PluginClientContext } from "@getpaseo/plugin/client";

afterEach(() => { vi.useRealTimers(); });
it.each(["abort", "dispose"])("stops an in-flight sample on %s", async method => {
  vi.useFakeTimers();
  const control = new AbortController();
  const push = vi.fn();
  const sample = vi.fn(async () => pillReading(1, 2));
  const dispose = streamLoad(control.signal, sample, push);
  if (method === "abort") control.abort();
  else dispose();
  await vi.advanceTimersByTimeAsync(REFRESH_MS * 3);
  expect(sample).toHaveBeenCalledTimes(1);
  expect(push).not.toHaveBeenCalled();
  dispose();
});

it("shares a stream, falls back after a stall and ignores late events after release", async () => {
  vi.useFakeTimers();
  const reading = pillReading(1, 2);
  const release = Object.assign(vi.fn(), {ready:Promise.resolve()});
  const subscribe = vi.fn((_contract, _input, emit) => { emit(reading); return release; });
  const store = createLoadStream({ subscribe } as unknown as PluginClientContext);
  const a = store.subscribe(vi.fn()), b = store.subscribe(vi.fn());
  expect(subscribe).toHaveBeenCalledTimes(1);
  expect(store.snapshot()).toEqual(reading);
  a();
  expect(release).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(REFRESH_MS * 3);
  expect(store.snapshot()).toBeNull();
  b();
  expect(release).toHaveBeenCalledTimes(1);
  subscribe.mock.calls[0]![2](reading);
  expect(store.snapshot()).toBeNull();
});
