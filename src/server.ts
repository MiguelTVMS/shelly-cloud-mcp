import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  ShellyClient,
  extractSwitchOutputState,
  summarizeDeviceFromAllStatus,
  validateCoverCommand,
  validateLightCommand,
} from "./shelly-client.js";
import type {
  CoverCommand,
  GroupControlRequest,
  LightCommand,
  SwitchCommand,
  V2GetDevicesRequest,
} from "./shelly-client.js";

export const SERVER_NAME = "shelly-cloud-mcp";
export const SERVER_VERSION = "0.1.4";

function buildPick(
  pick: readonly string[] | undefined,
  pickStatus: readonly string[] | undefined,
  pickSettings: readonly string[] | undefined,
): V2GetDevicesRequest["pick"] | undefined {
  const status = [...(pick ?? []), ...(pickStatus ?? [])];
  const settings = [...(pickSettings ?? [])];
  if (status.length === 0 && settings.length === 0) {
    return undefined;
  }
  return {
    ...(status.length > 0 ? { status } : {}),
    ...(settings.length > 0 ? { settings } : {}),
  };
}

const pickSchema = z
  .array(z.string().min(1))
  .optional()
  .describe(
    "Optional top-level status keys to return, e.g. ['sys', 'wifi', 'switch:0']. Shorthand for pick_status.",
  );

function jsonResult(data: unknown): CallToolResult {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

function errorResult(error: unknown): CallToolResult {
  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: message,
      },
    ],
  };
}

const READ_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

const CONTROL_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
} as const;

const switchCommandSchema = z.object({
  on: z.boolean().describe("Desired output state (true = on, false = off)."),
  toggle_after: z
    .number()
    .positive()
    .optional()
    .describe("Optional timer in seconds after which the switch reverts to the opposite state."),
});

const lightCommandSchema = z.object({
  on: z.boolean().optional().describe("Turn light on (true) or off (false)."),
  toggle_after: z
    .number()
    .positive()
    .optional()
    .describe("Optional timer in seconds after which the light reverts to the opposite state."),
  mode: z.enum(["color", "white"]).optional().describe("Operating mode if supported by the device."),
  temperature: z
    .number()
    .int()
    .min(2700)
    .max(7000)
    .optional()
    .describe("Color temperature in Kelvin (2700-7000, white mode)."),
  brightness: z
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe("Brightness percentage (0-100, white mode)."),
  red: z.number().int().min(0).max(255).optional().describe("Red channel (0-255, color mode)."),
  green: z.number().int().min(0).max(255).optional().describe("Green channel (0-255, color mode)."),
  blue: z.number().int().min(0).max(255).optional().describe("Blue channel (0-255, color mode)."),
  white: z.number().int().min(0).max(255).optional().describe("White channel (0-255, color mode)."),
  gain: z.number().min(0).max(100).optional().describe("RGB color gain percentage (0-100)."),
  effect: z
    .number()
    .int()
    .min(0)
    .max(6)
    .optional()
    .describe("Built-in lighting effect index (0-6, if supported)."),
});

const coverCommandSchema = z.object({
  position: z
    .union([z.enum(["open", "close", "stop"]), z.number().min(0).max(100)])
    .optional()
    .describe("Target cover action ('open', 'close', 'stop') or open percentage (0-100)."),
  duration: z
    .number()
    .positive()
    .optional()
    .describe("Duration in seconds; only valid when position is 'open', 'close', or 'stop'."),
  relative: z
    .number()
    .min(-100)
    .max(100)
    .optional()
    .describe("Relative position change (-100 to 100). Cannot be combined with position."),
  slatPosition: z
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe("Target slat tilt percentage (0-100). Cannot be combined with slatRelative."),
  slatRelative: z
    .number()
    .min(-100)
    .max(100)
    .optional()
    .describe("Relative slat tilt change (-100 to 100). Cannot be combined with slatPosition."),
});

function buildLightCommand(input: z.infer<typeof lightCommandSchema>): LightCommand {
  return {
    ...(input.on !== undefined ? { on: input.on } : {}),
    ...(input.toggle_after !== undefined ? { toggle_after: input.toggle_after } : {}),
    ...(input.mode !== undefined ? { mode: input.mode } : {}),
    ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
    ...(input.brightness !== undefined ? { brightness: input.brightness } : {}),
    ...(input.red !== undefined ? { red: input.red } : {}),
    ...(input.green !== undefined ? { green: input.green } : {}),
    ...(input.blue !== undefined ? { blue: input.blue } : {}),
    ...(input.white !== undefined ? { white: input.white } : {}),
    ...(input.gain !== undefined ? { gain: input.gain } : {}),
    ...(input.effect !== undefined ? { effect: input.effect } : {}),
  };
}

function buildCoverCommand(input: z.infer<typeof coverCommandSchema>): CoverCommand {
  return {
    ...(input.position !== undefined ? { position: input.position } : {}),
    ...(input.duration !== undefined ? { duration: input.duration } : {}),
    ...(input.relative !== undefined ? { relative: input.relative } : {}),
    ...(input.slatPosition !== undefined ? { slatPosition: input.slatPosition } : {}),
    ...(input.slatRelative !== undefined ? { slatRelative: input.slatRelative } : {}),
  };
}

export function createShellyMcpServer(client: ShellyClient): McpServer {
  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });

  // 1. Read: List all devices
  server.registerTool(
    "shelly_list_devices",
    {
      title: "List Shelly Cloud Devices",
      description:
        "List all Shelly devices registered to the Shelly Cloud account with online state, model/generation, Wi-Fi signal, firmware update availability, and key telemetry.",
      inputSchema: {
        online_only: z
          .boolean()
          .optional()
          .describe("When true, return only currently online devices."),
        include_raw: z
          .boolean()
          .optional()
          .describe("When true, include the raw Shelly Cloud status object for each device."),
      },
      annotations: READ_ANNOTATIONS,
    },
    async ({ online_only, include_raw }) => {
      try {
        const allStatus = await client.getAllDevicesStatus();
        let summaries = Object.entries(allStatus).map(([id, raw]) =>
          summarizeDeviceFromAllStatus(id, raw),
        );
        summaries.sort((a, b) => a.id.localeCompare(b.id));

        const totalCount = summaries.length;
        const onlineCount = summaries.filter((d) => d.online).length;

        if (online_only === true) {
          summaries = summaries.filter((d) => d.online);
        }

        const devices =
          include_raw === true
            ? summaries.map((summary) => ({
                ...summary,
                raw: allStatus[summary.id],
              }))
            : summaries;

        return jsonResult({
          total_devices: totalCount,
          online_devices: onlineCount,
          returned_devices: devices.length,
          devices,
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 2. Read: Get single device status/settings (v2)
  server.registerTool(
    "shelly_get_device_status",
    {
      title: "Get Shelly Device Status",
      description:
        "Fetch full status (and optionally settings) for a single Shelly device via the Shelly Cloud v2 API.",
      inputSchema: {
        device_id: z.string().min(1).describe("Shelly device ID (e.g. b48a0a1cd978)."),
        include_settings: z
          .boolean()
          .optional()
          .describe("When true, also request device settings in addition to status."),
        pick: pickSchema,
        pick_status: z
          .array(z.string().min(1))
          .optional()
          .describe("Optional top-level status keys to pick (e.g. ['sys', 'switch:0'])."),
        pick_settings: z
          .array(z.string().min(1))
          .optional()
          .describe("Optional top-level settings keys to pick (e.g. ['ble', 'wifi'])."),
      },
      annotations: READ_ANNOTATIONS,
    },
    async ({ device_id, include_settings, pick, pick_status, pick_settings }) => {
      try {
        const select: ("status" | "settings")[] = ["status"];
        if (include_settings === true) {
          select.push("settings");
        }

        const pickRequest = buildPick(pick, pick_status, pick_settings);

        const devices = await client.getDevicesV2({
          ids: [device_id],
          select,
          ...(pickRequest !== undefined ? { pick: pickRequest } : {}),
        });

        const device = devices[0];
        if (device === undefined) {
          return errorResult(`Device "${device_id}" was not returned by Shelly Cloud.`);
        }

        return jsonResult(device);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 3. Read: Batch get devices status/settings (v2, up to 10 devices)
  server.registerTool(
    "shelly_get_devices_status",
    {
      title: "Batch Get Shelly Devices Status",
      description:
        "Fetch status and/or settings for up to 10 Shelly devices in a single Shelly Cloud v2 API call (recommended to stay within the 1 req/s rate limit).",
      inputSchema: {
        device_ids: z
          .array(z.string().min(1))
          .min(1)
          .max(10)
          .describe("List of 1 to 10 Shelly device IDs."),
        select: z
          .array(z.enum(["status", "settings"]))
          .min(1)
          .optional()
          .describe("Additional sections to fetch: 'status', 'settings', or both (default: ['status'])."),
        pick: pickSchema,
        pick_status: z
          .array(z.string().min(1))
          .optional()
          .describe("Optional top-level status keys to pick across all requested devices."),
        pick_settings: z
          .array(z.string().min(1))
          .optional()
          .describe("Optional top-level settings keys to pick across all requested devices."),
      },
      annotations: READ_ANNOTATIONS,
    },
    async ({ device_ids, select, pick, pick_status, pick_settings }) => {
      try {
        const pickRequest = buildPick(pick, pick_status, pick_settings);

        const devices = await client.getDevicesV2({
          ids: device_ids,
          select: select ?? ["status"],
          ...(pickRequest !== undefined ? { pick: pickRequest } : {}),
        });

        return jsonResult({
          requested: device_ids.length,
          returned: devices.length,
          devices,
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 4. Read: Check firmware updates
  server.registerTool(
    "shelly_check_firmware_updates",
    {
      title: "Check Shelly Firmware Updates",
      description:
        "Inspect all Shelly devices on the account and report which ones have available stable or beta firmware updates.",
      inputSchema: {
        include_beta: z
          .boolean()
          .optional()
          .describe("When true, include devices that only have a beta/test firmware update available."),
      },
      annotations: READ_ANNOTATIONS,
    },
    async ({ include_beta }) => {
      try {
        const allStatus = await client.getAllDevicesStatus();
        const summaries = Object.entries(allStatus)
          .map(([id, raw]) => summarizeDeviceFromAllStatus(id, raw))
          .sort((a, b) => a.id.localeCompare(b.id));

        const withUpdates = summaries.filter((d) =>
          include_beta === true
            ? d.firmware.hasStableUpdate || d.firmware.hasBetaUpdate
            : d.firmware.hasStableUpdate,
        );

        return jsonResult({
          total_devices: summaries.length,
          devices_with_updates: withUpdates.length,
          updates: withUpdates.map((d) => ({
            id: d.id,
            ...(d.name !== undefined ? { name: d.name } : {}),
            ...(d.code !== undefined ? { code: d.code } : {}),
            ...(d.gen !== undefined ? { gen: d.gen } : {}),
            online: d.online,
            firmware: d.firmware,
          })),
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 5. Control: Switch / Relay / Plug
  server.registerTool(
    "shelly_control_switch",
    {
      title: "Control Shelly Switch / Relay",
      description:
        "Turn a Shelly switch, relay, or smart plug on, off, or toggle it (supports Gen1, Gen2, Gen3, and Gen4 via Shelly Cloud v2 API). Note: 'toggle' performs a read followed by a write.",
      inputSchema: {
        device_id: z.string().min(1).describe("Shelly device ID."),
        channel: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Output channel index (defaults to 0)."),
        action: z
          .enum(["on", "off", "toggle"])
          .describe("Action to execute: 'on', 'off', or 'toggle'."),
        toggle_after: z
          .number()
          .positive()
          .optional()
          .describe("Optional timer in seconds after which the output reverts to the opposite state."),
      },
      annotations: CONTROL_ANNOTATIONS,
    },
    async ({ device_id, channel, action, toggle_after }) => {
      try {
        const ch = channel ?? 0;
        let targetOn: boolean;
        let previousState: boolean | undefined;

        if (action === "toggle") {
          const states = await client.getDevicesV2({
            ids: [device_id],
            select: ["status"],
          });
          const device = states[0];
          if (device === undefined) {
            return errorResult(`Cannot toggle: device "${device_id}" was not found.`);
          }
          previousState = extractSwitchOutputState(device, ch);
          if (previousState === undefined) {
            return errorResult(
              `Cannot toggle: unable to determine current output state for device "${device_id}" channel ${ch}.`,
            );
          }
          targetOn = !previousState;
        } else {
          targetOn = action === "on";
        }

        await client.setSwitch({
          id: device_id,
          channel: ch,
          on: targetOn,
          ...(toggle_after !== undefined ? { toggle_after } : {}),
        });

        return jsonResult({
          ok: true,
          device_id,
          channel: ch,
          action,
          ...(previousState !== undefined ? { previous_on: previousState } : {}),
          on: targetOn,
          ...(toggle_after !== undefined ? { toggle_after } : {}),
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 6. Control: Light / Dimmer / RGBW
  server.registerTool(
    "shelly_control_light",
    {
      title: "Control Shelly Light / Dimmer",
      description:
        "Control a Shelly light, dimmer, or RGBW controller via the Shelly Cloud v2 API (on/off, brightness, color temperature, RGB, white, gain, effect, or timer).",
      inputSchema: {
        device_id: z.string().min(1).describe("Shelly device ID."),
        channel: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Light channel index (defaults to 0)."),
        ...lightCommandSchema.shape,
      },
      annotations: CONTROL_ANNOTATIONS,
    },
    async ({ device_id, channel, ...rest }) => {
      try {
        const ch = channel ?? 0;
        const command = buildLightCommand(rest);
        validateLightCommand(command);

        await client.setLight({
          id: device_id,
          channel: ch,
          ...command,
        });

        return jsonResult({
          ok: true,
          device_id,
          channel: ch,
          command,
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 7. Control: Cover / Roller
  server.registerTool(
    "shelly_control_cover",
    {
      title: "Control Shelly Cover / Roller",
      description:
        "Control a Shelly cover or roller shutter via the Shelly Cloud v2 API (open, close, stop, absolute/relative position, slat tilt, or timed movement).",
      inputSchema: {
        device_id: z.string().min(1).describe("Shelly device ID."),
        channel: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Cover channel index (defaults to 0)."),
        ...coverCommandSchema.shape,
      },
      annotations: CONTROL_ANNOTATIONS,
    },
    async ({ device_id, channel, ...rest }) => {
      try {
        const ch = channel ?? 0;
        const command = buildCoverCommand(rest);
        validateCoverCommand(command);

        await client.setCover({
          id: device_id,
          channel: ch,
          ...command,
        });

        return jsonResult({
          ok: true,
          device_id,
          channel: ch,
          command,
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 8. Control: Device Groups (v2 /v2/devices/api/set/groups)
  server.registerTool(
    "shelly_control_group",
    {
      title: "Control Shelly Device Groups",
      description:
        "Control multiple Shelly switches, covers, and/or lights in a single Shelly Cloud v2 API call. Device IDs use '<ID>_<CHANNEL>' format (or '<ID>' for channel 0).",
      inputSchema: {
        switch_group: z
          .object({
            ids: z
              .array(z.string().min(1))
              .min(1)
              .describe("List of '<DEVICE_ID>_<CHANNEL>' or '<DEVICE_ID>' targets."),
            command: switchCommandSchema,
          })
          .optional()
          .describe("Optional group of switches/relays to control."),
        cover_group: z
          .object({
            ids: z
              .array(z.string().min(1))
              .min(1)
              .describe("List of '<DEVICE_ID>_<CHANNEL>' or '<DEVICE_ID>' targets."),
            command: coverCommandSchema,
          })
          .optional()
          .describe("Optional group of covers/rollers to control."),
        light_group: z
          .object({
            ids: z
              .array(z.string().min(1))
              .min(1)
              .describe("List of '<DEVICE_ID>_<CHANNEL>' or '<DEVICE_ID>' targets."),
            command: lightCommandSchema,
          })
          .optional()
          .describe("Optional group of lights/dimmers to control."),
      },
      annotations: CONTROL_ANNOTATIONS,
    },
    async ({ switch_group, cover_group, light_group }) => {
      try {
        let switchPayload: { ids: string[]; command: SwitchCommand } | undefined;
        if (switch_group !== undefined) {
          switchPayload = {
            ids: switch_group.ids,
            command: {
              on: switch_group.command.on,
              ...(switch_group.command.toggle_after !== undefined
                ? { toggle_after: switch_group.command.toggle_after }
                : {}),
            },
          };
        }

        let coverPayload: { ids: string[]; command: CoverCommand } | undefined;
        if (cover_group !== undefined) {
          const cmd = buildCoverCommand(cover_group.command);
          validateCoverCommand(cmd);
          coverPayload = { ids: cover_group.ids, command: cmd };
        }

        let lightPayload: { ids: string[]; command: LightCommand } | undefined;
        if (light_group !== undefined) {
          const cmd = buildLightCommand(light_group.command);
          validateLightCommand(cmd);
          lightPayload = { ids: light_group.ids, command: cmd };
        }

        const request: GroupControlRequest = {
          ...(switchPayload !== undefined ? { switch: switchPayload } : {}),
          ...(coverPayload !== undefined ? { cover: coverPayload } : {}),
          ...(lightPayload !== undefined ? { light: lightPayload } : {}),
        };

        const response = await client.setGroups(request);
        const failedCount = response.failedCommands
          ? Object.keys(response.failedCommands).length
          : 0;

        return jsonResult({
          ok: failedCount === 0,
          failed_count: failedCount,
          ...(response.failedCommands !== undefined
            ? { failed_commands: response.failedCommands }
            : {}),
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  return server;
}
