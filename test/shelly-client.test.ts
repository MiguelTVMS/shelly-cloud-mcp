import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ShellyApiError,
  ShellyClient,
  extractSwitchOutputState,
  summarizeDeviceFromAllStatus,
} from "../src/shelly-client.js";
import type { FetchLike } from "../src/shelly-client.js";

const SECRET_KEY = "test-secret-auth-key-12345";

function makeClient(fetchFn: FetchLike, sleepLog?: number[]): ShellyClient {
  return new ShellyClient({
    serverUrl: "https://shelly-10-eu.shelly.cloud",
    authKey: SECRET_KEY,
    minIntervalMs: 0,
    baseRetryDelayMs: 50,
    maxRetries: 2,
    fetchFn,
    sleepFn: async (ms) => {
      sleepLog?.push(ms);
    },
  });
}

describe("ShellyClient", () => {
  it("lists all devices via POST /device/all_status", async () => {
    let capturedUrl = "";
    let capturedBody = "";

    const client = makeClient(async (input, init) => {
      capturedUrl = String(input);
      capturedBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          isok: true,
          data: {
            devices_status: {
              b48a0a1cd978: {
                _dev_info: { online: true, code: "SNPL-00112EU", gen: "G2" },
                "switch:0": { output: true, apower: 42.5 },
              },
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const devices = await client.getAllDevicesStatus();
    assert.equal(capturedUrl, "https://shelly-10-eu.shelly.cloud/device/all_status");
    assert.equal(capturedBody, `auth_key=${SECRET_KEY}`);
    assert.equal(Object.keys(devices).length, 1);
  });

  it("fetches devices via v2 /v2/devices/api/get with select and pick", async () => {
    let capturedUrl = "";
    let capturedPayload: unknown;

    const client = makeClient(async (input, init) => {
      capturedUrl = String(input);
      capturedPayload = JSON.parse(String(init?.body ?? "{}"));
      return new Response(
        JSON.stringify([
          {
            id: "b48a0a1cd978",
            type: "relay",
            code: "SNPL-00112EU",
            gen: "G2",
            online: 1,
            status: { sys: { uptime: 123 } },
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const states = await client.getDevicesV2({
      ids: ["b48a0a1cd978"],
      select: ["status"],
      pick: { status: ["sys"] },
    });

    assert.equal(
      capturedUrl,
      `https://shelly-10-eu.shelly.cloud/v2/devices/api/get?auth_key=${SECRET_KEY}`,
    );
    assert.deepEqual(capturedPayload, {
      ids: ["b48a0a1cd978"],
      select: ["status"],
      pick: { status: ["sys"] },
    });
    assert.equal(states.length, 1);
    assert.equal(states[0]?.id, "b48a0a1cd978");
  });

  it("sends the documented pick shape, adds picked sections to select, and drops empty lists", async () => {
    const payloads: unknown[] = [];
    const client = makeClient(async (_input, init) => {
      payloads.push(JSON.parse(String(init?.body ?? "{}")));
      return new Response("[]", { status: 200 });
    });

    await client.getDevicesV2({
      ids: ["a"],
      select: ["status"],
      pick: { status: ["sys", "sys", "wifi"], settings: ["ble"] },
    });
    await client.getDevicesV2({ ids: ["a"], pick: { status: [], settings: [] } });

    assert.deepEqual(payloads[0], {
      ids: ["a"],
      select: ["status", "settings"],
      pick: { status: ["sys", "wifi"], settings: ["ble"] },
    });
    assert.deepEqual(payloads[1], { ids: ["a"] });
  });

  it("filters status and settings client-side when Shelly returns extra keys", async () => {
    const client = makeClient(
      async () =>
        new Response(
          JSON.stringify([
            {
              id: "d1",
              online: 1,
              status: { sys: { uptime: 1 }, wifi: { rssi: -50 }, ble: {}, "switch:0": { output: true } },
              settings: { ble: { enable: true }, wifi: { sta: {} } },
            },
            { id: "d2", online: 1, status: { cloud: { connected: true } } },
            { id: "d3", online: 0 },
          ]),
          { status: 200 },
        ),
    );

    const picked = await client.getDevicesV2({
      ids: ["d1", "d2", "d3"],
      select: ["status", "settings"],
      pick: { status: ["sys", "wifi", "switch:0", "nope"], settings: ["ble"] },
    });
    assert.deepEqual(Object.keys(picked[0]?.status ?? {}).sort(), ["switch:0", "sys", "wifi"]);
    assert.deepEqual(Object.keys(picked[0]?.settings ?? {}), ["ble"]);
    assert.equal(picked[1]?.status, undefined, "status removed when no picked key exists");
    assert.equal(picked[2]?.status, undefined);
    assert.equal(picked[1]?.id, "d2");

    const full = await client.getDevicesV2({ ids: ["d1"], select: ["status"] });
    assert.deepEqual(Object.keys(full[0]?.status ?? {}).sort(), ["ble", "switch:0", "sys", "wifi"]);
  });

  it("rejects empty or >10 device ID lists in getDevicesV2", async () => {
    const client = makeClient(async () => new Response("[]", { status: 200 }));
    await assert.rejects(() => client.getDevicesV2({ ids: [] }), /1 and 10/);
    await assert.rejects(
      () => client.getDevicesV2({ ids: Array.from({ length: 11 }, (_, i) => `dev${i}`) }),
      /1 and 10/,
    );
  });

  it("retries HTTP 429 respecting Retry-After header", async () => {
    let attempts = 0;
    const sleeps: number[] = [];

    const client = makeClient(async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response("Too Many Requests", {
          status: 429,
          headers: { "Retry-After": "2" },
        });
      }
      return new Response("", { status: 200 });
    }, sleeps);

    await client.setSwitch({ id: "dev1", channel: 0, on: true });
    assert.equal(attempts, 2);
    assert.deepEqual(sleeps, [2000]);
  });

  it("redacts auth_key from API errors and network errors", async () => {
    const apiClient = makeClient(async () => {
      return new Response(
        JSON.stringify({
          error: "DEVICE_OFFLINE",
          data: { messages: [`Failed for auth_key=${SECRET_KEY}`] },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    });

    await assert.rejects(
      () => apiClient.setSwitch({ id: "dev1", on: true }),
      (error: unknown) => {
        assert.ok(error instanceof ShellyApiError);
        assert.equal(error.statusCode, 400);
        assert.equal(error.errorCode, "DEVICE_OFFLINE");
        assert.equal(error.message.includes(SECRET_KEY), false);
        assert.equal(error.messages?.[0]?.includes(SECRET_KEY), false);
        assert.match(error.message, /\[REDACTED\]/);
        return true;
      },
    );

    const netClient = makeClient(async () => {
      throw new Error(`fetch failed for https://shelly-10-eu.shelly.cloud?auth_key=${SECRET_KEY}`);
    });

    await assert.rejects(
      () => netClient.getAllDevicesStatus(),
      (error: unknown) => {
        assert.ok(error instanceof ShellyApiError);
        assert.equal(error.message.includes(SECRET_KEY), false);
        assert.match(error.message, /\[REDACTED\]/);
        return true;
      },
    );
  });

  it("validates cover and light commands before sending HTTP requests", async () => {
    let called = false;
    const client = makeClient(async () => {
      called = true;
      return new Response("", { status: 200 });
    });

    await assert.rejects(
      () => client.setCover({ id: "c1", position: 50, relative: 10 }),
      /position.*relative/i,
    );
    await assert.rejects(
      () => client.setCover({ id: "c1", position: 50, duration: 5 }),
      /duration/i,
    );
    await assert.rejects(
      () => client.setLight({ id: "l1" }),
      /requires 'on'/i,
    );
    assert.equal(called, false);
  });

  it("handles group control failedCommands responses", async () => {
    const client = makeClient(async () => {
      return new Response(
        JSON.stringify({
          failedCommands: {
            "aabbcc_0": "DEVICE_NOT_FOUND",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await client.setGroups({
      switch: {
        ids: ["aabbcc_0", "ddeeff_0"],
        command: { on: false },
      },
    });
    assert.deepEqual(result, {
      failedCommands: { aabbcc_0: "DEVICE_NOT_FOUND" },
    });
  });
});

describe("device status helpers", () => {
  it("summarizes both Gen2+ and Gen1 device statuses", () => {
    const gen2 = summarizeDeviceFromAllStatus("b48a0a1cd978", {
      _dev_info: { online: true, code: "SNPL-00112EU", gen: "G2" },
      wifi: { sta_ip: "10.3.20.50", rssi: -55 },
      "switch:0": { output: true, apower: 12.3, voltage: 231.5 },
      sys: {
        fw_ver: "1.3.0",
        available_updates: {
          stable: { version: "1.4.2" },
          beta: { version: "1.5.0-beta1" },
        },
      },
    });

    assert.equal(gen2.online, true);
    assert.equal(gen2.code, "SNPL-00112EU");
    assert.equal(gen2.ip, "10.3.20.50");
    assert.equal(gen2.rssi, -55);
    assert.equal(gen2.firmware.hasStableUpdate, true);
    assert.equal(gen2.firmware.stableVersion, "1.4.2");
    assert.equal(gen2.firmware.hasBetaUpdate, true);
    assert.deepEqual(gen2.telemetry["switch:0"], {
      output: true,
      apower_w: 12.3,
      voltage_v: 231.5,
    });

    const gen1 = summarizeDeviceFromAllStatus("a1b2c3", {
      online: true,
      wifi_sta: { ip: "10.3.20.60", rssi: -68 },
      relays: [{ ison: false }],
      meters: [{ power: 0 }],
      update: { has_update: true, old_version: "20230503", new_version: "20230913" },
    });

    assert.equal(gen1.online, true);
    assert.equal(gen1.ip, "10.3.20.60");
    assert.equal(gen1.firmware.hasStableUpdate, true);
    assert.equal(gen1.firmware.stableVersion, "20230913");
    assert.deepEqual(gen1.telemetry["relays"], [{ channel: 0, ison: false }]);
  });

  it("extracts switch output state for Gen2+ and Gen1 devices", () => {
    assert.equal(
      extractSwitchOutputState(
        { id: "g2", online: 1, status: { "switch:1": { output: true } } },
        1,
      ),
      true,
    );
    assert.equal(
      extractSwitchOutputState(
        { id: "g1", online: 1, status: { relays: [{ ison: false }, { ison: true }] } },
        0,
      ),
      false,
    );
    assert.equal(extractSwitchOutputState({ id: "none", online: 1 }, 0), undefined);
  });
});
