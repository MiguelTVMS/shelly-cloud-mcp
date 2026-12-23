import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { RateLimiter } from "../src/rate-limiter.js";

describe("RateLimiter", () => {
  it("paces consecutive concurrent requests by at least minIntervalMs", async () => {
    let fakeNow = 1000;
    const sleeps: number[] = [];
    const timestamps: number[] = [];

    const limiter = new RateLimiter({
      minIntervalMs: 1050,
      now: () => fakeNow,
      sleep: async (ms) => {
        sleeps.push(ms);
        fakeNow += ms;
      },
    });

    const results = await Promise.all([
      limiter.schedule(async () => {
        timestamps.push(fakeNow);
        return "first";
      }),
      limiter.schedule(async () => {
        timestamps.push(fakeNow);
        return "second";
      }),
      limiter.schedule(async () => {
        timestamps.push(fakeNow);
        return "third";
      }),
    ]);

    assert.deepEqual(results, ["first", "second", "third"]);
    assert.deepEqual(sleeps, [1050, 1050]);
    assert.deepEqual(timestamps, [1000, 2050, 3100]);
  });

  it("continues processing queued tasks after a failed task", async () => {
    const limiter = new RateLimiter({
      minIntervalMs: 0,
      sleep: async () => undefined,
    });

    await assert.rejects(
      limiter.schedule(async () => {
        throw new Error("boom");
      }),
      /boom/,
    );

    const next = await limiter.schedule(async () => "recovered");
    assert.equal(next, "recovered");
  });
});
