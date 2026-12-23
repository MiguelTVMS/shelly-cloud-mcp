import { afterEach, describe, expect, it, vi } from "vitest";
import { ShellyApiError, ShellyClient } from "../src/shelly-client.js";
import { SECRET_KEY, SERVER_URL, jsonResponse, makeTestClient } from "./helpers.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("ShellyClient construction", () => {
  it("rejects an empty or whitespace-only auth key", () => {
    expect(() => new ShellyClient({ serverUrl: SERVER_URL, authKey: "   " })).toThrow(/authKey must not be empty/);
  });

  it("rejects insecure or malformed server URLs", () => {
    expect(() => new ShellyClient({ serverUrl: "http://shelly.cloud", authKey: "k" })).toThrow(/HTTPS/);
  });

  it("falls back to global fetch and real timers, with default retry settings", async () => {
    const globalFetch = vi.fn(async () => jsonResponse({ isok: true, data: { devices_status: {} } }));
    vi.stubGlobal("fetch", globalFetch);
    const client = new ShellyClient({ serverUrl: "shelly-10-eu.shelly.cloud/", authKey: " key " });
    await expect(client.getAllDevicesStatus()).resolves.toEqual({});
    expect(globalFetch).toHaveBeenCalledTimes(1);
    const [url, init] = globalFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://shelly-10-eu.shelly.cloud/device/all_status");
    expect(init.body).toBe("auth_key=key");
  });

  it("uses the real timer based sleep when no sleepFn is supplied", async () => {
    vi.useFakeTimers();
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("", { status: 429, headers: { "Retry-After": "2" } }))
      .mockResolvedValueOnce(jsonResponse({ isok: true, data: { devices_status: {} } }));
    const client = new ShellyClient({
      serverUrl: SERVER_URL,
      authKey: SECRET_KEY,
      minIntervalMs: 0,
      maxRetries: 1,
      fetchFn,
    });
    const pending = client.getAllDevicesStatus();
    await vi.advanceTimersByTimeAsync(2000);
    await expect(pending).resolves.toEqual({});
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("forwards a custom clock to the rate limiter", async () => {
    let now = 10_000;
    const sleeps: number[] = [];
    const fetchFn = vi.fn<typeof fetch>(async () => jsonResponse({ isok: true, data: { devices_status: {} } }));
    const client = new ShellyClient({
      serverUrl: SERVER_URL,
      authKey: SECRET_KEY,
      minIntervalMs: 1000,
      nowFn: () => now,
      fetchFn,
      sleepFn: async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
    });
    await client.getAllDevicesStatus();
    await client.getAllDevicesStatus();
    expect(sleeps).toEqual([1000]);
  });
});

describe("ShellyApiError", () => {
  it("redacts the auth key from message, errorCode and messages and keeps the status code", () => {
    const error = new ShellyApiError(`bad ${SECRET_KEY}`, SECRET_KEY, {
      statusCode: 401,
      errorCode: `code-${SECRET_KEY}`,
      messages: [`m1 ${SECRET_KEY}`, "m2"],
    });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("ShellyApiError");
    expect(error.message).toBe("bad [REDACTED]");
    expect(error.statusCode).toBe(401);
    expect(error.errorCode).toBe("code-[REDACTED]");
    expect(error.messages).toEqual(["m1 [REDACTED]", "m2"]);
  });

  it("leaves optional details undefined when none are supplied", () => {
    const error = new ShellyApiError("plain", SECRET_KEY);
    expect(error.statusCode).toBeUndefined();
    expect(error.errorCode).toBeUndefined();
    expect(error.messages).toBeUndefined();
  });
});

describe("retry and 429 backoff", () => {
  const okBody = { isok: true, data: { devices_status: {} } };

  it("uses exponential backoff when Retry-After is missing", async () => {
    const { client, sleeps, fetchFn } = makeTestClient(
      [new Response("", { status: 429 }), new Response("", { status: 429 }), jsonResponse(okBody)],
      { maxRetries: 3, baseRetryDelayMs: 100 },
    );
    await client.getAllDevicesStatus();
    expect(sleeps).toEqual([100, 200]);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("honors a numeric Retry-After header (seconds, rounded up)", async () => {
    const { client, sleeps } = makeTestClient([
      new Response("", { status: 429, headers: { "Retry-After": "1.2" } }),
      jsonResponse(okBody),
    ]);
    await client.getAllDevicesStatus();
    expect(sleeps).toEqual([1200]);
  });

  it("honors an HTTP-date Retry-After header", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const { client, sleeps } = makeTestClient([
      new Response("", { status: 429, headers: { "Retry-After": "Thu, 01 Jan 2026 00:00:05 GMT" } }),
      jsonResponse(okBody),
    ]);
    await client.getAllDevicesStatus();
    expect(sleeps).toEqual([5000]);
  });

  it("does not sleep when Retry-After resolves to zero (0 seconds or a past date)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const { client, sleeps, fetchFn } = makeTestClient([
      new Response("", { status: 429, headers: { "Retry-After": "0" } }),
      new Response("", { status: 429, headers: { "Retry-After": "Wed, 01 Jan 2025 00:00:00 GMT" } }),
      jsonResponse(okBody),
    ]);
    await client.getAllDevicesStatus();
    expect(sleeps).toEqual([]);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("falls back to exponential backoff when Retry-After is unparseable", async () => {
    const { client, sleeps } = makeTestClient([
      new Response("", { status: 429, headers: { "Retry-After": "soon-ish" } }),
      jsonResponse(okBody),
    ]);
    await client.getAllDevicesStatus();
    expect(sleeps).toEqual([100]);
  });

  it("gives up after maxRetries and surfaces the 429 as an API error", async () => {
    const { client, sleeps, fetchFn } = makeTestClient(
      [new Response(JSON.stringify({ error: "RATE_LIMIT" }), { status: 429 })],
      { maxRetries: 2 },
    );
    await expect(client.getAllDevicesStatus()).rejects.toMatchObject({
      name: "ShellyApiError",
      statusCode: 429,
      errorCode: "RATE_LIMIT",
    });
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(sleeps).toHaveLength(2);
  });

  it("does not retry other HTTP errors", async () => {
    const { client, fetchFn } = makeTestClient([new Response("", { status: 500 })]);
    await expect(client.getAllDevicesStatus()).rejects.toThrow("Shelly Cloud API error (HTTP 500)");
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("wraps network failures (Error and non-Error) and redacts the key", async () => {
    const first = makeTestClient(() => {
      throw new Error(`connect ECONNREFUSED auth_key=${SECRET_KEY}`);
    });
    const err = await first.client.getAllDevicesStatus().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ShellyApiError);
    expect((err as Error).message).toMatch(/^Network error contacting Shelly Cloud: connect ECONNREFUSED/);
    expect((err as Error).message).not.toContain(SECRET_KEY);

    const second = makeTestClient(() => {
      throw "plain string failure";
    });
    await expect(second.client.getAllDevicesStatus()).rejects.toThrow(
      "Network error contacting Shelly Cloud: plain string failure",
    );
  });
});

describe("error response parsing", () => {
  it("combines error code and data.messages", async () => {
    const { client } = makeTestClient([
      jsonResponse({ error: "WRONG_KEY", data: { messages: ["first", 7, "second"] } }, 401),
    ]);
    await expect(client.getAllDevicesStatus()).rejects.toMatchObject({
      message: "Shelly Cloud API error (HTTP 401): WRONG_KEY - first; second",
      statusCode: 401,
      errorCode: "WRONG_KEY",
      messages: ["first", "second"],
    });
  });

  it("formats an 'errors' object into messages", async () => {
    const { client } = makeTestClient([jsonResponse({ errors: { auth_key: "invalid", other: 5 } }, 400)]);
    await expect(client.getAllDevicesStatus()).rejects.toMatchObject({
      message: "Shelly Cloud API error (HTTP 400): auth_key: invalid; other: 5",
      messages: ["auth_key: invalid", "other: 5"],
    });
  });

  it("includes a truncated raw body for non-JSON error responses", async () => {
    const { client } = makeTestClient([new Response("x".repeat(500), { status: 502 })]);
    const err = (await client.getAllDevicesStatus().catch((e: unknown) => e)) as ShellyApiError;
    expect(err.message).toBe(`Shelly Cloud API error (HTTP 502): ${"x".repeat(300)}`);
    expect(err.errorCode).toBeUndefined();
  });

  it("includes the raw body for JSON that carries no recognised fields", async () => {
    const { client } = makeTestClient([jsonResponse({ unexpected: true }, 418)]);
    await expect(client.getAllDevicesStatus()).rejects.toThrow(
      'Shelly Cloud API error (HTTP 418): {"unexpected":true}',
    );
  });

  it("handles JSON array bodies and empty bodies", async () => {
    const arr = makeTestClient([jsonResponse([1, 2], 400)]);
    await expect(arr.client.getAllDevicesStatus()).rejects.toThrow("(HTTP 400): [1,2]");
    const empty = makeTestClient([new Response("", { status: 503 })]);
    await expect(empty.client.getAllDevicesStatus()).rejects.toThrow(/^Shelly Cloud API error \(HTTP 503\)$/);
  });

  it("handles an unreadable error body", async () => {
    const broken = new Response("", { status: 500 });
    vi.spyOn(broken, "text").mockRejectedValue(new Error("stream failure"));
    const { client } = makeTestClient([() => broken]);
    await expect(client.getAllDevicesStatus()).rejects.toThrow(/^Shelly Cloud API error \(HTTP 500\)$/);
  });

  it("prefers the error code over the raw body when messages are empty", async () => {
    const { client } = makeTestClient([jsonResponse({ error: "ONLY_CODE", data: { messages: [] } }, 400)]);
    await expect(client.getAllDevicesStatus()).rejects.toThrow("(HTTP 400): ONLY_CODE");
  });

  it("redacts the auth key echoed back in error bodies", async () => {
    const { client } = makeTestClient([
      jsonResponse({ error: "E", data: { messages: [`key ${SECRET_KEY} rejected`] } }, 403),
    ]);
    const err = (await client.getAllDevicesStatus().catch((e: unknown) => e)) as ShellyApiError;
    expect(err.message).not.toContain(SECRET_KEY);
    expect(err.messages?.join(" ")).not.toContain(SECRET_KEY);
  });
});

describe("getAllDevicesStatus", () => {
  it("sends a form-encoded POST and keeps only object statuses", async () => {
    const { client, calls } = makeTestClient([
      jsonResponse({ isok: true, data: { devices_status: { a: { x: 1 }, b: "nope", c: null } } }),
    ]);
    await expect(client.getAllDevicesStatus()).resolves.toEqual({ a: { x: 1 } });
    expect(calls[0]).toMatchObject({
      url: `${SERVER_URL}/device/all_status`,
      method: "POST",
      rawBody: `auth_key=${SECRET_KEY}`,
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    });
  });

  it("returns an empty object when data or devices_status is missing", async () => {
    await expect(makeTestClient([jsonResponse({ isok: true })]).client.getAllDevicesStatus()).resolves.toEqual({});
    await expect(
      makeTestClient([jsonResponse({ isok: true, data: { devices_status: [] } })]).client.getAllDevicesStatus(),
    ).resolves.toEqual({});
  });

  it("rejects a non-object payload", async () => {
    const { client } = makeTestClient([jsonResponse([1])]);
    await expect(client.getAllDevicesStatus()).rejects.toThrow("Unexpected non-object response from /device/all_status.");
  });

  it("reports isok=false with and without error details", async () => {
    const withErrors = makeTestClient([jsonResponse({ isok: false, errors: { wrong_key: "bad", n: 3 } })]);
    await expect(withErrors.client.getAllDevicesStatus()).rejects.toMatchObject({
      message: "Shelly Cloud returned isok=false for /device/all_status: wrong_key: bad; n: 3",
      messages: ["wrong_key: bad", "n: 3"],
    });
    const bare = makeTestClient([jsonResponse({ isok: false })]);
    const err = (await bare.client.getAllDevicesStatus().catch((e: unknown) => e)) as ShellyApiError;
    expect(err.message).toBe("Shelly Cloud returned isok=false for /device/all_status");
    expect(err.messages).toBeUndefined();
  });
});

describe("getDevicesV2", () => {
  const device = { id: "d1", online: 1, status: { sys: {}, wifi: {} }, settings: { ble: {}, wifi: {} } };

  it("posts to the v2 endpoint with the auth key in the query string", async () => {
    const { client, calls } = makeTestClient([jsonResponse([device])]);
    const result = await client.getDevicesV2({ ids: ["d1"] });
    expect(result).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${SERVER_URL}/v2/devices/api/get?auth_key=${SECRET_KEY}`);
    expect(calls[0]?.body).toEqual({ ids: ["d1"] });
    expect(calls[0]?.headers["Content-Type"]).toBe("application/json");
  });

  it("deduplicates select and pick keys and merges picked sections into select", async () => {
    const { client, calls } = makeTestClient([jsonResponse([device])]);
    await client.getDevicesV2({
      ids: ["d1", "d2"],
      select: ["status", "status"],
      pick: { status: ["sys", "sys", "wifi"], settings: ["ble"] },
    });
    expect(calls[0]?.body).toEqual({
      ids: ["d1", "d2"],
      select: ["status", "settings"],
      pick: { status: ["sys", "wifi"], settings: ["ble"] },
    });
  });

  it("accepts exactly ten IDs", async () => {
    const { client } = makeTestClient([jsonResponse([])]);
    await expect(client.getDevicesV2({ ids: Array.from({ length: 10 }, (_, i) => `d${i}`) })).resolves.toEqual([]);
  });

  it("surfaces HTTP errors and non-array payloads", async () => {
    const failing = makeTestClient([jsonResponse({ error: "NOPE" }, 404)]);
    await expect(failing.client.getDevicesV2({ ids: ["x"] })).rejects.toThrow("NOPE");
    const wrongShape = makeTestClient([jsonResponse({ not: "an array" })]);
    await expect(wrongShape.client.getDevicesV2({ ids: ["x"] })).rejects.toThrow(
      "Unexpected non-array response from /v2/devices/api/get.",
    );
  });
});

describe("setSwitch", () => {
  it("sends channel 0 by default and omits toggle_after when unset", async () => {
    const { client, calls } = makeTestClient([new Response("", { status: 200 })]);
    await client.setSwitch({ id: "sw", on: true });
    expect(calls[0]?.url).toBe(`${SERVER_URL}/v2/devices/api/set/switch?auth_key=${SECRET_KEY}`);
    expect(calls[0]?.body).toEqual({ id: "sw", channel: 0, on: true });
  });

  it("sends explicit channel and toggle_after", async () => {
    const { client, calls } = makeTestClient([new Response("", { status: 200 })]);
    await client.setSwitch({ id: "sw", channel: 1, on: false, toggle_after: 30 });
    expect(calls[0]?.body).toEqual({ id: "sw", channel: 1, on: false, toggle_after: 30 });
  });

  it("throws a redacted error on failure", async () => {
    const { client } = makeTestClient([jsonResponse({ error: "OFFLINE" }, 400)]);
    await expect(client.setSwitch({ id: "sw", on: true })).rejects.toThrow("OFFLINE");
  });
});

describe("setLight", () => {
  it("sends every supported lighting parameter", async () => {
    const { client, calls } = makeTestClient([new Response("", { status: 200 })]);
    await client.setLight({
      id: "lt",
      channel: 2,
      on: true,
      toggle_after: 5,
      mode: "color",
      temperature: 3000,
      brightness: 50,
      red: 1,
      green: 2,
      blue: 3,
      white: 4,
      gain: 5,
      effect: 6,
    });
    expect(calls[0]?.url).toContain("/v2/devices/api/set/light?");
    expect(calls[0]?.body).toEqual({
      id: "lt",
      channel: 2,
      on: true,
      toggle_after: 5,
      mode: "color",
      temperature: 3000,
      brightness: 50,
      red: 1,
      green: 2,
      blue: 3,
      white: 4,
      gain: 5,
      effect: 6,
    });
  });

  it("defaults to channel 0 and sends only supplied parameters", async () => {
    const { client, calls } = makeTestClient([new Response("", { status: 200 })]);
    await client.setLight({ id: "lt", brightness: 0 });
    expect(calls[0]?.body).toEqual({ id: "lt", channel: 0, brightness: 0 });
  });

  it("validates before sending and surfaces API errors", async () => {
    const { client, fetchFn } = makeTestClient([jsonResponse({ error: "X" }, 400)]);
    await expect(client.setLight({ id: "lt" })).rejects.toThrow(/at least one lighting parameter/);
    expect(fetchFn).not.toHaveBeenCalled();
    await expect(client.setLight({ id: "lt", on: true })).rejects.toThrow("X");
  });
});

describe("setCover", () => {
  it("sends every supported cover parameter", async () => {
    const first = makeTestClient([new Response("", { status: 200 })]);
    await first.client.setCover({ id: "cv", channel: 1, position: "open", duration: 12, slatPosition: 40 });
    expect(first.calls[0]?.url).toContain("/v2/devices/api/set/cover?");
    expect(first.calls[0]?.body).toEqual({ id: "cv", channel: 1, position: "open", duration: 12, slatPosition: 40 });

    const second = makeTestClient([new Response("", { status: 200 })]);
    await second.client.setCover({ id: "cv", relative: -20, slatRelative: 10 });
    expect(second.calls[0]?.body).toEqual({ id: "cv", channel: 0, relative: -20, slatRelative: 10 });
  });

  it("validates before sending and surfaces API errors", async () => {
    const { client, fetchFn } = makeTestClient([jsonResponse({ error: "JAMMED" }, 500)]);
    await expect(client.setCover({ id: "cv" })).rejects.toThrow(/at least one of/);
    expect(fetchFn).not.toHaveBeenCalled();
    await expect(client.setCover({ id: "cv", position: 10 })).rejects.toThrow("JAMMED");
  });
});

describe("setGroups", () => {
  it("requires at least one group", async () => {
    const { client, fetchFn } = makeTestClient([new Response("{}", { status: 200 })]);
    await expect(client.setGroups({})).rejects.toThrow(/requires at least one of/);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("validates cover and light commands", async () => {
    const { client, fetchFn } = makeTestClient([new Response("{}", { status: 200 })]);
    await expect(client.setGroups({ cover: { ids: ["c"], command: {} } })).rejects.toThrow(/Cover command/);
    await expect(client.setGroups({ light: { ids: ["l"], command: {} } })).rejects.toThrow(/Light command/);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("sends all three groups and returns an empty result for empty bodies", async () => {
    const { client, calls } = makeTestClient([new Response("  ", { status: 200 })]);
    const request = {
      switch: { ids: ["s_0"], command: { on: true } },
      cover: { ids: ["c_0"], command: { position: "close" as const } },
      light: { ids: ["l_0"], command: { on: false } },
    };
    await expect(client.setGroups(request)).resolves.toEqual({});
    expect(calls[0]?.url).toContain("/v2/devices/api/set/groups?");
    expect(calls[0]?.body).toEqual(request);
  });

  it("returns stringified failedCommands", async () => {
    const { client } = makeTestClient([jsonResponse({ failedCommands: { a: "offline", b: 3 } })]);
    await expect(client.setGroups({ switch: { ids: ["a"], command: { on: true } } })).resolves.toEqual({
      failedCommands: { a: "offline", b: "3" },
    });
  });

  it("tolerates non-JSON or unrelated 200 bodies", async () => {
    const text = makeTestClient([new Response("OK", { status: 200 })]);
    await expect(text.client.setGroups({ switch: { ids: ["a"], command: { on: true } } })).resolves.toEqual({});
    const other = makeTestClient([jsonResponse({ something: "else" })]);
    await expect(other.client.setGroups({ switch: { ids: ["a"], command: { on: true } } })).resolves.toEqual({});
    const arr = makeTestClient([jsonResponse([1])]);
    await expect(arr.client.setGroups({ switch: { ids: ["a"], command: { on: true } } })).resolves.toEqual({});
  });

  it("surfaces HTTP errors", async () => {
    const { client } = makeTestClient([jsonResponse({ error: "FORBIDDEN" }, 403)]);
    await expect(client.setGroups({ switch: { ids: ["a"], command: { on: true } } })).rejects.toThrow("FORBIDDEN");
  });
});
