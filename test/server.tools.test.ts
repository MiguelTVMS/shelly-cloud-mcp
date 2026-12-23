import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { SERVER_NAME, SERVER_VERSION, createShellyMcpServer } from "../src/server.js";
import type { ShellyClient } from "../src/shelly-client.js";
import { SECRET_KEY, jsonResponse, makeTestClient } from "./helpers.js";
import type { RecordedCall } from "./helpers.js";

type Responder = (url: string, init: RequestInit | undefined) => Response | Promise<Response>;

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()?.();
  }
});

async function connect(shelly: ShellyClient): Promise<Client> {
  const server = createShellyMcpServer(shelly);
  const client = new Client({ name: "coverage-test-client", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  cleanups.push(async () => {
    await Promise.all([client.close(), server.close()]);
  });
  return client;
}

async function setup(responder: Responder): Promise<{ mcp: Client; calls: RecordedCall[] }> {
  const { client, calls } = makeTestClient(responder);
  return { mcp: await connect(client), calls };
}

function text(result: unknown): string {
  const content = (result as { content?: { type: string; text: string }[] }).content ?? [];
  return content[0]?.text ?? "";
}

function parsed<T = Record<string, unknown>>(result: unknown): T {
  return JSON.parse(text(result)) as T;
}

function isError(result: unknown): boolean {
  return (result as { isError?: boolean }).isError === true;
}

/** A client stub whose every method rejects with a non-Error value. */
function throwingClient(value: unknown): ShellyClient {
  const fail = async (): Promise<never> => {
    throw value;
  };
  return {
    getAllDevicesStatus: fail,
    getDevicesV2: fail,
    setSwitch: fail,
    setLight: fail,
    setCover: fail,
    setGroups: fail,
  } as unknown as ShellyClient;
}

const allStatus = {
  isok: true,
  data: {
    devices_status: {
      zeta: { _dev_info: { online: false, code: "SHSW-1", gen: "G1" }, update: { has_update: false } },
      alpha: {
        _dev_info: { online: true, code: "S4SW-001P16EU", gen: 4, name: "Kitchen" },
        sys: { fw_ver: "1.0.0", available_updates: { stable: { version: "1.1.0" } } },
      },
      beta: {
        _dev_info: { online: true, code: "SBHT", gen: 3 },
        sys: { fw_ver: "2.0.0", available_updates: { beta: { version: "2.1.0-beta" } } },
      },
    },
  },
};

describe("server metadata", () => {
  it("exports name and version constants and reports them on initialize", async () => {
    expect(SERVER_NAME).toBe("shelly-cloud-mcp");
    expect(SERVER_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    const { mcp } = await setup(() => new Response("{}"));
    expect(mcp.getServerVersion()).toMatchObject({ name: SERVER_NAME, version: SERVER_VERSION });
  });

  it("exposes JSON schemas with required fields for every tool", async () => {
    const { mcp } = await setup(() => new Response("{}"));
    const { tools } = await mcp.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "shelly_check_firmware_updates",
      "shelly_control_cover",
      "shelly_control_group",
      "shelly_control_light",
      "shelly_control_switch",
      "shelly_get_device_status",
      "shelly_get_devices_status",
      "shelly_list_devices",
    ]);
    const byName = new Map(tools.map((t) => [t.name, t]));
    expect(byName.get("shelly_control_switch")?.inputSchema.required).toEqual(["device_id", "action"]);
    expect(byName.get("shelly_get_devices_status")?.inputSchema.required).toEqual(["device_ids"]);
    expect(byName.get("shelly_get_device_status")?.inputSchema.required).toEqual(["device_id"]);
    for (const tool of tools) {
      expect(tool.description?.length ?? 0).toBeGreaterThan(20);
    }
  });
});

describe("shelly_list_devices", () => {
  const responder: Responder = () => jsonResponse(allStatus);

  it("returns sorted summaries with counts", async () => {
    const { mcp } = await setup(responder);
    const result = await mcp.callTool({ name: "shelly_list_devices", arguments: {} });
    const body = parsed<{ total_devices: number; online_devices: number; returned_devices: number; devices: { id: string; raw?: unknown }[] }>(result);
    expect(body.total_devices).toBe(3);
    expect(body.online_devices).toBe(2);
    expect(body.returned_devices).toBe(3);
    expect(body.devices.map((d) => d.id)).toEqual(["alpha", "beta", "zeta"]);
    expect(body.devices[0]?.raw).toBeUndefined();
  });

  it("filters to online devices and can include raw status", async () => {
    const { mcp } = await setup(responder);
    const result = await mcp.callTool({
      name: "shelly_list_devices",
      arguments: { online_only: true, include_raw: true },
    });
    const body = parsed<{ returned_devices: number; devices: { id: string; raw: Record<string, unknown> }[] }>(result);
    expect(body.returned_devices).toBe(2);
    expect(body.devices.map((d) => d.id)).toEqual(["alpha", "beta"]);
    expect(body.devices[0]?.raw).toHaveProperty("_dev_info");
  });

  it("returns isError with a redacted message on API failures", async () => {
    const { mcp } = await setup(() => jsonResponse({ error: "BAD", data: { messages: [SECRET_KEY] } }, 401));
    const result = await mcp.callTool({ name: "shelly_list_devices", arguments: {} });
    expect(isError(result)).toBe(true);
    expect(text(result)).toContain("BAD");
    expect(text(result)).not.toContain(SECRET_KEY);
  });

  it("stringifies non-Error failures", async () => {
    const mcp = await connect(throwingClient("kaboom"));
    const result = await mcp.callTool({ name: "shelly_list_devices", arguments: {} });
    expect(isError(result)).toBe(true);
    expect(text(result)).toBe("kaboom");
  });
});

describe("shelly_check_firmware_updates", () => {
  const responder: Responder = () => jsonResponse(allStatus);

  it("reports only stable updates by default", async () => {
    const { mcp } = await setup(responder);
    const body = parsed<{ total_devices: number; devices_with_updates: number; updates: { id: string; name?: string; code?: string; gen?: string }[] }>(
      await mcp.callTool({ name: "shelly_check_firmware_updates", arguments: {} }),
    );
    expect(body.total_devices).toBe(3);
    expect(body.devices_with_updates).toBe(1);
    expect(body.updates[0]).toMatchObject({ id: "alpha", name: "Kitchen", code: "S4SW-001P16EU", gen: "G4", online: true });
  });

  it("includes beta-only updates on request and omits absent optional fields", async () => {
    const { mcp } = await setup(responder);
    const body = parsed<{ devices_with_updates: number; updates: Record<string, unknown>[] }>(
      await mcp.callTool({ name: "shelly_check_firmware_updates", arguments: { include_beta: true } }),
    );
    expect(body.devices_with_updates).toBe(2);
    const betaOnly = body.updates.find((u) => u["id"] === "beta");
    expect(betaOnly).toBeDefined();
    expect(betaOnly).not.toHaveProperty("name");

    const bare = makeTestClient(() => jsonResponse({ isok: true, data: { devices_status: { bare: { online: true, update: { has_update: true, new_version: "3" } } } } }));
    const mcp2 = await connect(bare.client);
    const body2 = parsed<{ updates: Record<string, unknown>[] }>(
      await mcp2.callTool({ name: "shelly_check_firmware_updates", arguments: {} }),
    );
    expect(body2.updates[0]).not.toHaveProperty("code");
    expect(body2.updates[0]).not.toHaveProperty("gen");
  });

  it("returns isError on failures", async () => {
    const mcp = await connect(throwingClient(new Error("offline")));
    const result = await mcp.callTool({ name: "shelly_check_firmware_updates", arguments: {} });
    expect(isError(result)).toBe(true);
    expect(text(result)).toBe("offline");
  });
});

describe("shelly_get_device_status", () => {
  const device = { id: "dev1", online: 1, status: { sys: {}, wifi: {} }, settings: { ble: {}, cloud: {} } };

  it("requests status only by default", async () => {
    const { mcp, calls } = await setup(() => jsonResponse([device]));
    const body = parsed<{ id: string }>(await mcp.callTool({ name: "shelly_get_device_status", arguments: { device_id: "dev1" } }));
    expect(body.id).toBe("dev1");
    expect(calls[0]?.body).toEqual({ ids: ["dev1"], select: ["status"] });
  });

  it("requests settings when include_settings is true and merges pick aliases", async () => {
    const { mcp, calls } = await setup(() => jsonResponse([device]));
    await mcp.callTool({
      name: "shelly_get_device_status",
      arguments: { device_id: "dev1", include_settings: true, pick: ["sys"], pick_status: ["wifi"], pick_settings: ["ble"] },
    });
    expect(calls[0]?.body).toEqual({
      ids: ["dev1"],
      select: ["status", "settings"],
      pick: { status: ["sys", "wifi"], settings: ["ble"] },
    });
  });

  it("supports pick_settings alone", async () => {
    const { mcp, calls } = await setup(() => jsonResponse([device]));
    await mcp.callTool({ name: "shelly_get_device_status", arguments: { device_id: "dev1", pick_settings: ["ble"] } });
    expect(calls[0]?.body).toEqual({ ids: ["dev1"], select: ["status", "settings"], pick: { settings: ["ble"] } });
  });

  it("reports when Shelly Cloud returns no device", async () => {
    const { mcp } = await setup(() => jsonResponse([]));
    const result = await mcp.callTool({ name: "shelly_get_device_status", arguments: { device_id: "ghost" } });
    expect(isError(result)).toBe(true);
    expect(text(result)).toBe('Device "ghost" was not returned by Shelly Cloud.');
  });

  it("returns isError on API failures", async () => {
    const { mcp } = await setup(() => jsonResponse({ error: "NOPE" }, 404));
    const result = await mcp.callTool({ name: "shelly_get_device_status", arguments: { device_id: "dev1" } });
    expect(isError(result)).toBe(true);
    expect(text(result)).toContain("NOPE");
  });

  it("rejects invalid arguments through schema validation", async () => {
    const { mcp, calls } = await setup(() => jsonResponse([device]));
    const result = await mcp.callTool({ name: "shelly_get_device_status", arguments: { device_id: "" } }).catch((e: unknown) => e);
    const failed = result instanceof Error || isError(result);
    expect(failed).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

describe("shelly_get_devices_status", () => {
  const devices = [{ id: "a", online: 1, status: { sys: {} } }, { id: "b", online: 0 }];

  it("defaults to status and reports requested/returned counts", async () => {
    const { mcp, calls } = await setup(() => jsonResponse(devices));
    const body = parsed<{ requested: number; returned: number }>(
      await mcp.callTool({ name: "shelly_get_devices_status", arguments: { device_ids: ["a", "b"] } }),
    );
    expect(body).toMatchObject({ requested: 2, returned: 2 });
    expect(calls[0]?.body).toEqual({ ids: ["a", "b"], select: ["status"] });
  });

  it("honors explicit select without picks", async () => {
    const { mcp, calls } = await setup(() => jsonResponse(devices));
    await mcp.callTool({ name: "shelly_get_devices_status", arguments: { device_ids: ["a"], select: ["settings"] } });
    expect(calls[0]?.body).toEqual({ ids: ["a"], select: ["settings"] });
  });

  it("returns isError on failures", async () => {
    const mcp = await connect(throwingClient(new Error("down")));
    const result = await mcp.callTool({ name: "shelly_get_devices_status", arguments: { device_ids: ["a"] } });
    expect(isError(result)).toBe(true);
    expect(text(result)).toBe("down");
  });

  it("enforces the 1..10 device bound via schema validation", async () => {
    const { mcp, calls } = await setup(() => jsonResponse(devices));
    const tooMany = await mcp
      .callTool({ name: "shelly_get_devices_status", arguments: { device_ids: Array.from({ length: 11 }, (_, i) => `d${i}`) } })
      .catch((e: unknown) => e);
    const none = await mcp.callTool({ name: "shelly_get_devices_status", arguments: { device_ids: [] } }).catch((e: unknown) => e);
    for (const outcome of [tooMany, none]) {
      expect(outcome instanceof Error || isError(outcome)).toBe(true);
    }
    expect(calls).toHaveLength(0);
  });
});

describe("shelly_control_switch", () => {
  const okResponder: Responder = (url) => {
    if (url.includes("/v2/devices/api/get")) {
      return jsonResponse([{ id: "sw1", online: 1, status: { "switch:0": { output: false }, "switch:1": { output: true } } }]);
    }
    return new Response("", { status: 200 });
  };

  it("turns a switch on and off on the requested channel", async () => {
    const { mcp, calls } = await setup(okResponder);
    const on = parsed(await mcp.callTool({ name: "shelly_control_switch", arguments: { device_id: "sw1", action: "on", channel: 1, toggle_after: 10 } }));
    expect(on).toEqual({ ok: true, device_id: "sw1", channel: 1, action: "on", on: true, toggle_after: 10 });
    expect(calls[0]?.body).toEqual({ id: "sw1", channel: 1, on: true, toggle_after: 10 });

    const off = parsed(await mcp.callTool({ name: "shelly_control_switch", arguments: { device_id: "sw1", action: "off" } }));
    expect(off).toEqual({ ok: true, device_id: "sw1", channel: 0, action: "off", on: false });
    expect(calls[1]?.body).toEqual({ id: "sw1", channel: 0, on: false });
  });

  it("toggles based on the current state of the right channel", async () => {
    const { mcp, calls } = await setup(okResponder);
    const first = parsed(await mcp.callTool({ name: "shelly_control_switch", arguments: { device_id: "sw1", action: "toggle" } }));
    expect(first).toMatchObject({ previous_on: false, on: true });
    const second = parsed(await mcp.callTool({ name: "shelly_control_switch", arguments: { device_id: "sw1", action: "toggle", channel: 1 } }));
    expect(second).toMatchObject({ previous_on: true, on: false, channel: 1 });
    expect(calls.map((c) => c.url.split("?")[0]?.split("/").slice(-1)[0])).toEqual(["get", "switch", "get", "switch"]);
  });

  it("refuses to toggle unknown devices or unknown state", async () => {
    const missing = await setup(() => jsonResponse([]));
    const r1 = await missing.mcp.callTool({ name: "shelly_control_switch", arguments: { device_id: "x", action: "toggle" } });
    expect(isError(r1)).toBe(true);
    expect(text(r1)).toBe('Cannot toggle: device "x" was not found.');
    expect(missing.calls).toHaveLength(1);

    const unknownState = await setup(() => jsonResponse([{ id: "x", online: 1, status: {} }]));
    const r2 = await unknownState.mcp.callTool({ name: "shelly_control_switch", arguments: { device_id: "x", action: "toggle", channel: 2 } });
    expect(isError(r2)).toBe(true);
    expect(text(r2)).toBe('Cannot toggle: unable to determine current output state for device "x" channel 2.');
    expect(unknownState.calls).toHaveLength(1);
  });

  it("returns isError when the control call fails", async () => {
    const { mcp } = await setup(() => jsonResponse({ error: "DEVICE_OFFLINE", data: { messages: [`auth_key=${SECRET_KEY}`] } }, 400));
    const result = await mcp.callTool({ name: "shelly_control_switch", arguments: { device_id: "sw1", action: "on" } });
    expect(isError(result)).toBe(true);
    expect(text(result)).toContain("DEVICE_OFFLINE");
    expect(text(result)).not.toContain(SECRET_KEY);
  });

  it("rejects an invalid action via schema validation", async () => {
    const { mcp, calls } = await setup(okResponder);
    const outcome = await mcp.callTool({ name: "shelly_control_switch", arguments: { device_id: "sw1", action: "explode" } }).catch((e: unknown) => e);
    expect(outcome instanceof Error || isError(outcome)).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

describe("shelly_control_light", () => {
  it("sends every light parameter and defaults the channel", async () => {
    const { mcp, calls } = await setup(() => new Response("", { status: 200 }));
    const args = {
      device_id: "lt1",
      on: true,
      toggle_after: 3,
      mode: "color",
      temperature: 4000,
      brightness: 80,
      red: 10,
      green: 20,
      blue: 30,
      white: 40,
      gain: 50,
      effect: 2,
    };
    const body = parsed<{ ok: boolean; channel: number; command: Record<string, unknown> }>(
      await mcp.callTool({ name: "shelly_control_light", arguments: args }),
    );
    const { device_id: _deviceId, ...command } = args;
    expect(body).toEqual({ ok: true, device_id: "lt1", channel: 0, command });
    expect(calls[0]?.body).toEqual({ id: "lt1", channel: 0, ...command });
  });

  it("accepts an explicit channel", async () => {
    const { mcp, calls } = await setup(() => new Response("", { status: 200 }));
    await mcp.callTool({ name: "shelly_control_light", arguments: { device_id: "lt1", channel: 3, on: false } });
    expect(calls[0]?.body).toEqual({ id: "lt1", channel: 3, on: false });
  });

  it("errors when no lighting parameter is supplied", async () => {
    const { mcp, calls } = await setup(() => new Response("", { status: 200 }));
    const result = await mcp.callTool({ name: "shelly_control_light", arguments: { device_id: "lt1" } });
    expect(isError(result)).toBe(true);
    expect(text(result)).toMatch(/at least one lighting parameter/);
    expect(calls).toHaveLength(0);
  });

  it("returns isError on API failures and out-of-range values", async () => {
    const failing = await setup(() => jsonResponse({ error: "FAIL" }, 500));
    const r1 = await failing.mcp.callTool({ name: "shelly_control_light", arguments: { device_id: "lt1", on: true } });
    expect(isError(r1)).toBe(true);
    expect(text(r1)).toContain("FAIL");

    const ranged = await setup(() => new Response("", { status: 200 }));
    const r2 = await ranged.mcp.callTool({ name: "shelly_control_light", arguments: { device_id: "lt1", brightness: 150 } }).catch((e: unknown) => e);
    expect(r2 instanceof Error || isError(r2)).toBe(true);
    expect(ranged.calls).toHaveLength(0);
  });
});

describe("shelly_control_cover", () => {
  it("sends open/close/stop with duration, positions and slats", async () => {
    const { mcp, calls } = await setup(() => new Response("", { status: 200 }));
    const opened = parsed(await mcp.callTool({ name: "shelly_control_cover", arguments: { device_id: "cv", position: "open", duration: 5 } }));
    expect(opened).toEqual({ ok: true, device_id: "cv", channel: 0, command: { position: "open", duration: 5 } });

    await mcp.callTool({ name: "shelly_control_cover", arguments: { device_id: "cv", channel: 1, position: 35, slatPosition: 10 } });
    await mcp.callTool({ name: "shelly_control_cover", arguments: { device_id: "cv", relative: -15, slatRelative: 5 } });
    expect(calls.map((c) => c.body)).toEqual([
      { id: "cv", channel: 0, position: "open", duration: 5 },
      { id: "cv", channel: 1, position: 35, slatPosition: 10 },
      { id: "cv", channel: 0, relative: -15, slatRelative: 5 },
    ]);
  });

  it("reports validation errors without calling the API", async () => {
    const { mcp, calls } = await setup(() => new Response("", { status: 200 }));
    for (const [args, pattern] of [
      [{ device_id: "cv" }, /at least one of/],
      [{ device_id: "cv", position: 10, relative: 5 }, /both 'position' and 'relative'/],
      [{ device_id: "cv", duration: 5 }, /only valid when 'position'/],
    ] as const) {
      const result = await mcp.callTool({ name: "shelly_control_cover", arguments: args });
      expect(isError(result)).toBe(true);
      expect(text(result)).toMatch(pattern);
    }
    expect(calls).toHaveLength(0);
  });

  it("returns isError on API failures", async () => {
    const { mcp } = await setup(() => jsonResponse({ error: "STUCK" }, 500));
    const result = await mcp.callTool({ name: "shelly_control_cover", arguments: { device_id: "cv", position: "close" } });
    expect(isError(result)).toBe(true);
    expect(text(result)).toContain("STUCK");
  });
});

describe("shelly_control_group", () => {
  it("sends switch, cover and light groups together", async () => {
    const { mcp, calls } = await setup(() => jsonResponse({}));
    const body = parsed(
      await mcp.callTool({
        name: "shelly_control_group",
        arguments: {
          switch_group: { ids: ["s_0"], command: { on: true, toggle_after: 9 } },
          cover_group: { ids: ["c_0"], command: { position: "open", duration: 2 } },
          light_group: { ids: ["l_0"], command: { on: true, brightness: 20 } },
        },
      }),
    );
    expect(body).toEqual({ ok: true, failed_count: 0 });
    expect(calls[0]?.body).toEqual({
      switch: { ids: ["s_0"], command: { on: true, toggle_after: 9 } },
      cover: { ids: ["c_0"], command: { position: "open", duration: 2 } },
      light: { ids: ["l_0"], command: { on: true, brightness: 20 } },
    });
  });

  it("omits toggle_after for switch groups when unset", async () => {
    const { mcp, calls } = await setup(() => new Response("", { status: 200 }));
    await mcp.callTool({ name: "shelly_control_group", arguments: { switch_group: { ids: ["s_1"], command: { on: false } } } });
    expect(calls[0]?.body).toEqual({ switch: { ids: ["s_1"], command: { on: false } } });
  });

  it("reports failed commands with ok=false", async () => {
    const { mcp } = await setup(() => jsonResponse({ failedCommands: { s_0: "offline", s_1: "busy" } }));
    const body = parsed(
      await mcp.callTool({ name: "shelly_control_group", arguments: { switch_group: { ids: ["s_0", "s_1"], command: { on: true } } } }),
    );
    expect(body).toEqual({ ok: false, failed_count: 2, failed_commands: { s_0: "offline", s_1: "busy" } });
  });

  it("requires at least one group", async () => {
    const { mcp, calls } = await setup(() => new Response("", { status: 200 }));
    const result = await mcp.callTool({ name: "shelly_control_group", arguments: {} });
    expect(isError(result)).toBe(true);
    expect(text(result)).toMatch(/at least one of 'switch', 'cover', or 'light'/);
    expect(calls).toHaveLength(0);
  });

  it("validates cover and light commands inside groups", async () => {
    const { mcp, calls } = await setup(() => new Response("", { status: 200 }));
    const cover = await mcp.callTool({ name: "shelly_control_group", arguments: { cover_group: { ids: ["c"], command: {} } } });
    expect(isError(cover)).toBe(true);
    expect(text(cover)).toMatch(/Cover command/);
    const light = await mcp.callTool({ name: "shelly_control_group", arguments: { light_group: { ids: ["l"], command: {} } } });
    expect(isError(light)).toBe(true);
    expect(text(light)).toMatch(/Light command/);
    expect(calls).toHaveLength(0);
  });

  it("returns isError on API failures and non-Error throws", async () => {
    const failing = await setup(() => jsonResponse({ error: "GROUP_FAIL" }, 500));
    const r1 = await failing.mcp.callTool({ name: "shelly_control_group", arguments: { switch_group: { ids: ["s"], command: { on: true } } } });
    expect(isError(r1)).toBe(true);
    expect(text(r1)).toContain("GROUP_FAIL");

    const mcp = await connect(throwingClient(42));
    const r2 = await mcp.callTool({ name: "shelly_control_group", arguments: { switch_group: { ids: ["s"], command: { on: true } } } });
    expect(text(r2)).toBe("42");
  });
});
