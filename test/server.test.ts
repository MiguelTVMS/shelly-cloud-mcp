import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ShellyClient } from "../src/shelly-client.js";
import type { FetchLike } from "../src/shelly-client.js";
import { createShellyMcpServer } from "../src/server.js";

const SECRET_KEY = "mcp-test-secret-key";

async function createConnectedPair(fetchFn: FetchLike) {
  const shellyClient = new ShellyClient({
    serverUrl: "https://shelly-10-eu.shelly.cloud",
    authKey: SECRET_KEY,
    minIntervalMs: 0,
    fetchFn,
    sleepFn: async () => undefined,
  });

  const server = createShellyMcpServer(shellyClient);
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);

  return {
    client,
    close: async () => {
      await Promise.all([client.close(), server.close()]);
    },
  };
}

function getTextContent(result: unknown): string {
  const obj = typeof result === "object" && result !== null ? (result as Record<string, unknown>) : {};
  const items = Array.isArray(obj["content"]) ? obj["content"] : [];
  const first = items[0] as { type?: string; text?: string } | undefined;
  assert.equal(first?.type, "text");
  return first?.text ?? "";
}

describe("Shelly Cloud MCP Server", () => {
  it("registers all 8 tools with accurate read/control annotations", async () => {
    const pair = await createConnectedPair(async () => new Response("{}", { status: 200 }));
    try {
      const { tools } = await pair.client.listTools();
      const byName = new Map(tools.map((t) => [t.name, t]));

      assert.equal(tools.length, 8);

      for (const readTool of [
        "shelly_list_devices",
        "shelly_get_device_status",
        "shelly_get_devices_status",
        "shelly_check_firmware_updates",
      ]) {
        const tool = byName.get(readTool);
        assert.ok(tool, `missing read tool ${readTool}`);
        assert.equal(tool.annotations?.readOnlyHint, true);
        assert.equal(tool.annotations?.destructiveHint, false);
        assert.equal(tool.annotations?.idempotentHint, true);
        assert.equal(tool.annotations?.openWorldHint, true);
      }

      for (const controlTool of [
        "shelly_control_switch",
        "shelly_control_light",
        "shelly_control_cover",
        "shelly_control_group",
      ]) {
        const tool = byName.get(controlTool);
        assert.ok(tool, `missing control tool ${controlTool}`);
        assert.equal(tool.annotations?.readOnlyHint, false);
        assert.equal(tool.annotations?.destructiveHint, false);
        assert.equal(tool.annotations?.openWorldHint, true);
      }
    } finally {
      await pair.close();
    }
  });

  it("executes read tools: list devices, firmware check, single and batch v2 status", async () => {
    const pair = await createConnectedPair(async (input) => {
      const url = String(input);
      if (url.endsWith("/device/all_status")) {
        return new Response(
          JSON.stringify({
            isok: true,
            data: {
              devices_status: {
                dev1: {
                  _dev_info: { online: true, code: "SNSW-001P16EU", gen: "G2" },
                  sys: { available_updates: { stable: { version: "1.4.0" } } },
                },
                dev2: {
                  _dev_info: { online: false, code: "SHSW-1", gen: "G1" },
                },
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/v2/devices/api/get")) {
        return new Response(
          JSON.stringify([
            {
              id: "dev1",
              type: "relay",
              code: "SNSW-001P16EU",
              gen: "G2",
              online: 1,
              status: { "switch:0": { output: true } },
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    try {
      const listRes = await pair.client.callTool({
        name: "shelly_list_devices",
        arguments: { online_only: true },
      });
      const listJson = JSON.parse(getTextContent(listRes)) as {
        total_devices: number;
        online_devices: number;
        returned_devices: number;
      };
      assert.equal(listJson.total_devices, 2);
      assert.equal(listJson.online_devices, 1);
      assert.equal(listJson.returned_devices, 1);

      const fwRes = await pair.client.callTool({
        name: "shelly_check_firmware_updates",
        arguments: {},
      });
      const fwJson = JSON.parse(getTextContent(fwRes)) as {
        devices_with_updates: number;
      };
      assert.equal(fwJson.devices_with_updates, 1);

      const singleRes = await pair.client.callTool({
        name: "shelly_get_device_status",
        arguments: { device_id: "dev1" },
      });
      const singleJson = JSON.parse(getTextContent(singleRes)) as { id: string };
      assert.equal(singleJson.id, "dev1");

      const batchRes = await pair.client.callTool({
        name: "shelly_get_devices_status",
        arguments: { device_ids: ["dev1"] },
      });
      const batchJson = JSON.parse(getTextContent(batchRes)) as { returned: number };
      assert.equal(batchJson.returned, 1);
    } finally {
      await pair.close();
    }
  });

  it("honors pick (alias), pick_status and pick_settings on read tools", async () => {
    const payloads: unknown[] = [];
    const pair = await createConnectedPair(async (input, init) => {
      assert.ok(String(input).includes("/v2/devices/api/get"));
      payloads.push(JSON.parse(String(init?.body ?? "{}")));
      return new Response(
        JSON.stringify([
          {
            id: "dev1",
            online: 1,
            status: { sys: {}, wifi: {}, "switch:0": {}, cloud: {}, ble: {} },
            settings: { ble: {}, wifi: {} },
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    try {
      const single = await pair.client.callTool({
        name: "shelly_get_device_status",
        arguments: { device_id: "dev1", pick: ["sys", "wifi", "switch:0"] },
      });
      const singleJson = JSON.parse(getTextContent(single)) as { status: Record<string, unknown> };
      assert.deepEqual(Object.keys(singleJson.status).sort(), ["switch:0", "sys", "wifi"]);
      assert.deepEqual(payloads[0], {
        ids: ["dev1"],
        select: ["status"],
        pick: { status: ["sys", "wifi", "switch:0"] },
      });

      const batch = await pair.client.callTool({
        name: "shelly_get_devices_status",
        arguments: { device_ids: ["dev1"], pick: ["wifi"], pick_status: ["sys"], pick_settings: ["ble"] },
      });
      const batchJson = JSON.parse(getTextContent(batch)) as {
        devices: { status: Record<string, unknown>; settings: Record<string, unknown> }[];
      };
      assert.deepEqual(Object.keys(batchJson.devices[0]?.status ?? {}).sort(), ["sys", "wifi"]);
      assert.deepEqual(Object.keys(batchJson.devices[0]?.settings ?? {}), ["ble"]);
      assert.deepEqual(payloads[1], {
        ids: ["dev1"],
        select: ["status", "settings"],
        pick: { status: ["wifi", "sys"], settings: ["ble"] },
      });
    } finally {
      await pair.close();
    }
  });

  it("executes control tools including switch toggle, light, cover, and group", async () => {
    const calls: { url: string; body: unknown }[] = [];

    const pair = await createConnectedPair(async (input, init) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, body });

      if (url.includes("/v2/devices/api/get")) {
        return new Response(
          JSON.stringify([
            {
              id: "sw1",
              online: 1,
              status: { "switch:0": { output: true } },
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/v2/devices/api/set/groups")) {
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("", { status: 200 });
    });

    try {
      const toggleRes = await pair.client.callTool({
        name: "shelly_control_switch",
        arguments: { device_id: "sw1", action: "toggle", toggle_after: 30 },
      });
      const toggleJson = JSON.parse(getTextContent(toggleRes)) as {
        previous_on: boolean;
        on: boolean;
      };
      assert.equal(toggleJson.previous_on, true);
      assert.equal(toggleJson.on, false);

      const lightRes = await pair.client.callTool({
        name: "shelly_control_light",
        arguments: { device_id: "lt1", on: true, brightness: 75, temperature: 3000 },
      });
      assert.equal(lightRes.isError, undefined);

      const coverRes = await pair.client.callTool({
        name: "shelly_control_cover",
        arguments: { device_id: "cv1", position: 50 },
      });
      assert.equal(coverRes.isError, undefined);

      const groupRes = await pair.client.callTool({
        name: "shelly_control_group",
        arguments: {
          switch_group: { ids: ["sw1_0", "sw2_0"], command: { on: false } },
        },
      });
      const groupJson = JSON.parse(getTextContent(groupRes)) as { ok: boolean };
      assert.equal(groupJson.ok, true);

      assert.equal(calls.length, 5); // get + switch + light + cover + groups
    } finally {
      await pair.close();
    }
  });

  it("returns isError with redacted secrets when Shelly Cloud fails", async () => {
    const pair = await createConnectedPair(async () => {
      return new Response(
        JSON.stringify({
          error: "DEVICE_NOT_FOUND",
          data: { messages: [`Key ${SECRET_KEY} failed`] },
        }),
        { status: 404, headers: { "Content-Type": "application/json" } },
      );
    });

    try {
      const res = await pair.client.callTool({
        name: "shelly_control_switch",
        arguments: { device_id: "missing", action: "on" },
      });
      assert.equal(res.isError, true);
      const text = getTextContent(res);
      assert.equal(text.includes(SECRET_KEY), false);
      assert.match(text, /DEVICE_NOT_FOUND/);
    } finally {
      await pair.close();
    }
  });
});
