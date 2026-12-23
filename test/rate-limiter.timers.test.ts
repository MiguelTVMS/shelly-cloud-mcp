import { afterEach, describe, expect, it, vi } from "vitest";
import { RateLimiter } from "../src/rate-limiter.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("RateLimiter defaults", () => {
  it("uses the real clock and timers with the default 1050 ms interval", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const limiter = new RateLimiter();
    const started: number[] = [];

    const first = limiter.schedule(async () => {
      started.push(Date.now());
    });
    const second = limiter.schedule(async () => {
      started.push(Date.now());
    });

    await vi.advanceTimersByTimeAsync(0);
    await first;
    expect(started).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1049);
    expect(started).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await second;
    expect(started[1]! - started[0]!).toBe(1050);
  });

  it("clamps negative intervals to zero and never sleeps", async () => {
    const sleep = vi.fn(async () => undefined);
    const limiter = new RateLimiter({ minIntervalMs: -500, sleep });
    await limiter.schedule(async () => 1);
    await limiter.schedule(async () => 2);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("does not sleep when enough time has already elapsed", async () => {
    let now = 0;
    const sleep = vi.fn(async () => undefined);
    const limiter = new RateLimiter({ minIntervalMs: 100, now: () => now, sleep });
    await limiter.schedule(async () => "a");
    now = 500;
    await limiter.schedule(async () => "b");
    expect(sleep).not.toHaveBeenCalled();
  });

  it("propagates task results and rejections to the caller", async () => {
    const limiter = new RateLimiter({ minIntervalMs: 0 });
    await expect(limiter.schedule(async () => "value")).resolves.toBe("value");
    await expect(limiter.schedule(() => Promise.reject(new Error("nope")))).rejects.toThrow("nope");
  });
});
