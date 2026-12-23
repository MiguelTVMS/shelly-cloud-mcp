import { normalizeServerUrl, redactSecret } from "./config.js";
import { RateLimiter } from "./rate-limiter.js";

export type FetchLike = typeof fetch;

export interface ShellyClientOptions {
  readonly serverUrl: string;
  readonly authKey: string;
  readonly minIntervalMs?: number;
  readonly maxRetries?: number;
  readonly baseRetryDelayMs?: number;
  readonly fetchFn?: FetchLike;
  readonly sleepFn?: (ms: number) => Promise<void>;
  readonly nowFn?: () => number;
}

export interface V2GetDevicesRequest {
  readonly ids: readonly string[];
  readonly select?: readonly ("status" | "settings")[];
  readonly pick?: {
    readonly status?: readonly string[];
    readonly settings?: readonly string[];
  };
}

function uniqueKeys(keys: readonly string[] | undefined): string[] {
  return keys === undefined ? [] : [...new Set(keys)];
}

function pickKeys(
  section: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(section, key)) {
      picked[key] = section[key];
    }
  }
  return picked;
}

/**
 * Restricts a v2 device state to the picked top-level `status` / `settings` keys.
 * Mirrors Shelly's documented behavior: a section is removed when none of its picked keys exist.
 * Sections without a pick list are returned untouched.
 */
export function applyV2Pick(
  state: V2DeviceState,
  pickStatus: readonly string[],
  pickSettings: readonly string[],
): V2DeviceState {
  const { status, settings, ...rest } = state;
  const result: { -readonly [K in keyof V2DeviceState]: V2DeviceState[K] } = { ...rest };

  if (status !== undefined) {
    if (pickStatus.length === 0) {
      result.status = status;
    } else {
      const picked = pickKeys(status, pickStatus);
      if (Object.keys(picked).length > 0) {
        result.status = picked;
      }
    }
  }
  if (settings !== undefined) {
    if (pickSettings.length === 0) {
      result.settings = settings;
    } else {
      const picked = pickKeys(settings, pickSettings);
      if (Object.keys(picked).length > 0) {
        result.settings = picked;
      }
    }
  }
  return result;
}

export interface V2DeviceState {
  readonly id: string;
  readonly type?: string;
  readonly code?: string;
  readonly gen?: string | number;
  readonly online: 0 | 1 | boolean;
  readonly status?: Record<string, unknown>;
  readonly settings?: Record<string, unknown>;
}

export interface SwitchCommand {
  readonly on: boolean;
  readonly toggle_after?: number;
}

export interface LightCommand {
  readonly on?: boolean;
  readonly toggle_after?: number;
  readonly mode?: "color" | "white";
  readonly temperature?: number;
  readonly brightness?: number;
  readonly red?: number;
  readonly green?: number;
  readonly blue?: number;
  readonly white?: number;
  readonly gain?: number;
  readonly effect?: number;
}

export interface CoverCommand {
  readonly position?: "open" | "close" | "stop" | number;
  readonly duration?: number;
  readonly relative?: number;
  readonly slatPosition?: number;
  readonly slatRelative?: number;
}

export interface GroupControlRequest {
  readonly switch?: {
    readonly ids: readonly string[];
    readonly command: SwitchCommand;
  };
  readonly cover?: {
    readonly ids: readonly string[];
    readonly command: CoverCommand;
  };
  readonly light?: {
    readonly ids: readonly string[];
    readonly command: LightCommand;
  };
}

export interface GroupControlResponse {
  readonly failedCommands?: Record<string, string>;
}

export interface FirmwareUpdateInfo {
  readonly currentVersion?: string;
  readonly stableVersion?: string;
  readonly betaVersion?: string;
  readonly hasStableUpdate: boolean;
  readonly hasBetaUpdate: boolean;
}

export interface DeviceSummary {
  readonly id: string;
  readonly name?: string;
  readonly code?: string;
  readonly type?: string;
  readonly gen?: string;
  readonly online: boolean;
  readonly ip?: string;
  readonly rssi?: number;
  readonly firmware: FirmwareUpdateInfo;
  readonly telemetry: Record<string, unknown>;
}

export interface ShellyApiErrorDetails {
  readonly statusCode?: number;
  readonly errorCode?: string;
  readonly messages?: readonly string[];
}

export class ShellyApiError extends Error {
  readonly statusCode?: number;
  readonly errorCode?: string;
  readonly messages?: readonly string[];

  constructor(message: string, authKey: string, details: ShellyApiErrorDetails = {}) {
    super(redactSecret(message, authKey));
    this.name = "ShellyApiError";
    if (details.statusCode !== undefined) {
      this.statusCode = details.statusCode;
    }
    if (details.errorCode !== undefined) {
      this.errorCode = redactSecret(details.errorCode, authKey);
    }
    if (details.messages !== undefined) {
      this.messages = details.messages.map((m) => redactSecret(m, authKey));
    }
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function getNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function getBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function parseRetryAfterMs(headerValue: string | null, fallbackMs: number): number {
  if (headerValue === null) {
    return fallbackMs;
  }
  const seconds = Number(headerValue.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000);
  }
  const dateMs = Date.parse(headerValue);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return fallbackMs;
}

export function validateCoverCommand(command: CoverCommand): void {
  if (command.position !== undefined && command.relative !== undefined) {
    throw new Error("Cover command cannot specify both 'position' and 'relative'.");
  }
  if (command.slatPosition !== undefined && command.slatRelative !== undefined) {
    throw new Error("Cover command cannot specify both 'slatPosition' and 'slatRelative'.");
  }
  if (command.duration !== undefined) {
    if (
      command.position !== "open" &&
      command.position !== "close" &&
      command.position !== "stop"
    ) {
      throw new Error(
        "Cover 'duration' is only valid when 'position' is 'open', 'close', or 'stop'.",
      );
    }
    if (command.duration <= 0) {
      throw new Error("Cover 'duration' must be greater than 0.");
    }
  }
  if (
    command.position === undefined &&
    command.relative === undefined &&
    command.slatPosition === undefined &&
    command.slatRelative === undefined
  ) {
    throw new Error(
      "Cover command must specify at least one of 'position', 'relative', 'slatPosition', or 'slatRelative'.",
    );
  }
}

export function validateLightCommand(command: LightCommand): void {
  const hasAnyParam =
    command.on !== undefined ||
    command.toggle_after !== undefined ||
    command.mode !== undefined ||
    command.temperature !== undefined ||
    command.brightness !== undefined ||
    command.red !== undefined ||
    command.green !== undefined ||
    command.blue !== undefined ||
    command.white !== undefined ||
    command.gain !== undefined ||
    command.effect !== undefined;

  if (!hasAnyParam) {
    throw new Error(
      "Light command requires 'on' or at least one lighting parameter (brightness, temperature, RGB, white, gain, mode, effect).",
    );
  }
}

/**
 * Extracts the current boolean output state for a switch/relay channel from a
 * Shelly Cloud v2 device state payload (handles both Gen2/3/4 and Gen1 formats).
 */
export function extractSwitchOutputState(
  device: V2DeviceState,
  channel: number,
): boolean | undefined {
  const status = device.status;
  if (!isRecord(status)) {
    return undefined;
  }

  // Gen2/Gen3/Gen4: status["switch:0"].output
  const gen2Switch = status[`switch:${channel}`];
  if (isRecord(gen2Switch)) {
    const output = getBoolean(gen2Switch["output"]);
    if (output !== undefined) {
      return output;
    }
  }

  // Gen1: status.relays[channel].ison
  const relays = status["relays"];
  if (Array.isArray(relays)) {
    const relay = relays[channel];
    if (isRecord(relay)) {
      const ison = getBoolean(relay["ison"]);
      if (ison !== undefined) {
        return ison;
      }
    }
  }

  return undefined;
}

/**
 * Copies the listed numeric fields from a status component into a compact entry,
 * renaming them (for example to include units). Non-numeric values are skipped.
 */
function pickNumbers(
  value: Record<string, unknown>,
  fields: Record<string, string>,
): Record<string, number> {
  const entry: Record<string, number> = {};
  for (const [from, to] of Object.entries(fields)) {
    const n = value[from];
    if (typeof n === "number") entry[to] = n;
  }
  return entry;
}

/**
 * Converts a raw entry from /device/all_status into a compact, AI-friendly summary.
 */
export function summarizeDeviceFromAllStatus(
  id: string,
  raw: Record<string, unknown>,
): DeviceSummary {
  const devInfo = isRecord(raw["_dev_info"]) ? raw["_dev_info"] : undefined;
  const sys = isRecord(raw["sys"]) ? raw["sys"] : undefined;
  const wifi = isRecord(raw["wifi"])
    ? raw["wifi"]
    : isRecord(raw["wifi_sta"])
      ? raw["wifi_sta"]
      : undefined;

  const online =
    getBoolean(devInfo?.["online"]) ??
    getBoolean(raw["online"]) ??
    (isRecord(raw["cloud"]) ? getBoolean(raw["cloud"]["connected"]) : undefined) ??
    false;

  const code = getString(devInfo?.["code"]) ?? getString(raw["code"]);
  const type = getString(devInfo?.["type"]) ?? getString(raw["type"]);
  const genRaw = devInfo?.["gen"] ?? raw["gen"];
  const gen =
    typeof genRaw === "string"
      ? genRaw
      : typeof genRaw === "number"
        ? `G${genRaw}`
        : undefined;
  const name = getString(devInfo?.["name"]) ?? getString(raw["name"]);

  const ip = getString(wifi?.["sta_ip"]) ?? getString(wifi?.["ip"]);
  const rssi = getNumber(wifi?.["rssi"]);

  // Firmware & update info across Gen1 and Gen2/3/4
  let currentVersion =
    getString(raw["fw_ver"]) ??
    (isRecord(raw["update"]) ? getString(raw["update"]["old_version"]) : undefined) ??
    getString(sys?.["fw_ver"]);
  let stableVersion: string | undefined;
  let betaVersion: string | undefined;

  const avail = isRecord(sys?.["available_updates"])
    ? sys["available_updates"]
    : undefined;
  if (avail !== undefined) {
    if (isRecord(avail["stable"])) {
      stableVersion = getString(avail["stable"]["version"]);
    }
    if (isRecord(avail["beta"])) {
      betaVersion = getString(avail["beta"]["version"]);
    } else if (isRecord(avail["test"])) {
      betaVersion = getString(avail["test"]["version"]);
    }
  } else if (isRecord(raw["update"])) {
    const hasUpdate = getBoolean(raw["update"]["has_update"]);
    if (hasUpdate === true) {
      stableVersion = getString(raw["update"]["new_version"]);
    }
    if (currentVersion === undefined) {
      currentVersion = getString(raw["update"]["old_version"]);
    }
  }

  const firmware: FirmwareUpdateInfo = {
    ...(currentVersion !== undefined ? { currentVersion } : {}),
    ...(stableVersion !== undefined ? { stableVersion } : {}),
    ...(betaVersion !== undefined ? { betaVersion } : {}),
    hasStableUpdate: stableVersion !== undefined,
    hasBetaUpdate: betaVersion !== undefined,
  };

  // Extract concise component telemetry
  const telemetry: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!isRecord(value)) {
      continue;
    }
    if (key.startsWith("switch:")) {
      const entry: Record<string, unknown> = {};
      if (typeof value["output"] === "boolean") entry["output"] = value["output"];
      if (typeof value["apower"] === "number") entry["apower_w"] = value["apower"];
      if (typeof value["voltage"] === "number") entry["voltage_v"] = value["voltage"];
      if (typeof value["current"] === "number") entry["current_a"] = value["current"];
      if (isRecord(value["temperature"]) && typeof value["temperature"]["tC"] === "number") {
        entry["temp_c"] = value["temperature"]["tC"];
      }
      if (Object.keys(entry).length > 0) telemetry[key] = entry;
    } else if (key.startsWith("light:")) {
      const entry: Record<string, unknown> = {};
      if (typeof value["output"] === "boolean") entry["output"] = value["output"];
      if (typeof value["brightness"] === "number") entry["brightness"] = value["brightness"];
      if (typeof value["apower"] === "number") entry["apower_w"] = value["apower"];
      if (Object.keys(entry).length > 0) telemetry[key] = entry;
    } else if (key.startsWith("cover:")) {
      const entry: Record<string, unknown> = {};
      if (typeof value["state"] === "string") entry["state"] = value["state"];
      if (typeof value["current_pos"] === "number") entry["position"] = value["current_pos"];
      if (typeof value["apower"] === "number") entry["apower_w"] = value["apower"];
      if (Object.keys(entry).length > 0) telemetry[key] = entry;
    } else if (key.startsWith("temperature:")) {
      if (typeof value["tC"] === "number") telemetry[key] = { temp_c: value["tC"] };
    } else if (key.startsWith("humidity:")) {
      if (typeof value["rh"] === "number") telemetry[key] = { rh_pct: value["rh"] };
    } else if (key.startsWith("em1:")) {
      const entry = pickNumbers(value, {
        act_power: "act_power_w",
        aprt_power: "aprt_power_va",
        current: "current_a",
        voltage: "voltage_v",
        pf: "pf",
        freq: "freq_hz",
      });
      if (Object.keys(entry).length > 0) telemetry[key] = entry;
    } else if (key.startsWith("em1data:")) {
      const entry = pickNumbers(value, {
        total_act_energy: "total_act_energy_wh",
        total_act_ret_energy: "total_act_ret_energy_wh",
      });
      if (Object.keys(entry).length > 0) telemetry[key] = entry;
    } else if (key.startsWith("input:")) {
      const entry: Record<string, unknown> = {};
      if (typeof value["state"] === "boolean") entry["state"] = value["state"];
      if (typeof value["percent"] === "number") entry["percent"] = value["percent"];
      if (Object.keys(entry).length > 0) telemetry[key] = entry;
    } else if (key.startsWith("flood:")) {
      const entry: Record<string, unknown> = {};
      if (typeof value["alarm"] === "boolean") entry["alarm"] = value["alarm"];
      if (typeof value["mute"] === "boolean") entry["mute"] = value["mute"];
      if (typeof value["_alarm_mode"] === "string") entry["alarm_mode"] = value["_alarm_mode"];
      if (Object.keys(entry).length > 0) telemetry[key] = entry;
    } else if (key.startsWith("devicepower:")) {
      if (isRecord(value["battery"]) && typeof value["battery"]["percent"] === "number") {
        telemetry[key] = { battery_pct: value["battery"]["percent"] };
      }
    }
  }

  // Gen1 arrays
  if (Array.isArray(raw["relays"])) {
    telemetry["relays"] = raw["relays"].map((r, idx) =>
      isRecord(r) ? { channel: idx, ison: r["ison"] } : { channel: idx },
    );
  }
  if (Array.isArray(raw["meters"])) {
    telemetry["meters"] = raw["meters"].map((m, idx) =>
      isRecord(m) ? { channel: idx, power_w: m["power"] } : { channel: idx },
    );
  }
  if (Array.isArray(raw["lights"])) {
    telemetry["lights"] = raw["lights"].map((l, idx) =>
      isRecord(l)
        ? { channel: idx, ison: l["ison"], brightness: l["brightness"] }
        : { channel: idx },
    );
  }
  if (Array.isArray(raw["rollers"])) {
    telemetry["rollers"] = raw["rollers"].map((r, idx) =>
      isRecord(r)
        ? { channel: idx, state: r["state"], current_pos: r["current_pos"] }
        : { channel: idx },
    );
  }
  if (isRecord(raw["tmp"]) && typeof raw["tmp"]["tC"] === "number") {
    telemetry["temperature"] = { temp_c: raw["tmp"]["tC"] };
  }
  if (isRecord(raw["hum"]) && typeof raw["hum"]["value"] === "number") {
    telemetry["humidity"] = { rh_pct: raw["hum"]["value"] };
  }
  if (isRecord(raw["bat"]) && typeof raw["bat"]["value"] === "number") {
    telemetry["battery"] = { battery_pct: raw["bat"]["value"] };
  }

  return {
    id,
    ...(name !== undefined ? { name } : {}),
    ...(code !== undefined ? { code } : {}),
    ...(type !== undefined ? { type } : {}),
    ...(gen !== undefined ? { gen } : {}),
    online,
    ...(ip !== undefined ? { ip } : {}),
    ...(rssi !== undefined ? { rssi } : {}),
    firmware,
    telemetry,
  };
}

export class ShellyClient {
  private readonly serverUrl: string;
  private readonly authKey: string;
  private readonly fetchFn: FetchLike;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly maxRetries: number;
  private readonly baseRetryDelayMs: number;
  private readonly rateLimiter: RateLimiter;

  constructor(options: ShellyClientOptions) {
    this.serverUrl = normalizeServerUrl(options.serverUrl);
    const trimmedKey = options.authKey.trim();
    if (trimmedKey.length === 0) {
      throw new Error("authKey must not be empty.");
    }
    this.authKey = trimmedKey;
    this.fetchFn = options.fetchFn ?? fetch;
    this.sleepFn = options.sleepFn ?? defaultSleep;
    this.maxRetries = Math.max(0, options.maxRetries ?? 3);
    this.baseRetryDelayMs = Math.max(0, options.baseRetryDelayMs ?? 1200);
    this.rateLimiter = new RateLimiter({
      ...(options.minIntervalMs !== undefined
        ? { minIntervalMs: options.minIntervalMs }
        : {}),
      ...(options.nowFn !== undefined ? { now: options.nowFn } : {}),
      sleep: this.sleepFn,
    });
  }

  private async requestWithRetry(
    url: string,
    init: RequestInit,
  ): Promise<Response> {
    let attempt = 0;

    while (true) {
      let response: Response;
      try {
        response = await this.rateLimiter.schedule(() => this.fetchFn(url, init));
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error);
        throw new ShellyApiError(
          `Network error contacting Shelly Cloud: ${message}`,
          this.authKey,
        );
      }

      if (response.status === 429 && attempt < this.maxRetries) {
        const fallbackDelay = this.baseRetryDelayMs * Math.pow(2, attempt);
        const retryDelayMs = parseRetryAfterMs(
          response.headers.get("retry-after"),
          fallbackDelay,
        );
        attempt += 1;
        if (retryDelayMs > 0) {
          await this.sleepFn(retryDelayMs);
        }
        continue;
      }

      return response;
    }
  }

  private async parseErrorResponse(response: Response): Promise<never> {
    const rawText = await response.text().catch(() => "");
    let errorCode: string | undefined;
    let messages: string[] | undefined;

    if (rawText.length > 0) {
      try {
        const parsed: unknown = JSON.parse(rawText);
        if (isRecord(parsed)) {
          errorCode = getString(parsed["error"]);
          const data = parsed["data"];
          if (isRecord(data) && Array.isArray(data["messages"])) {
            messages = data["messages"].filter(
              (m): m is string => typeof m === "string",
            );
          } else if (isRecord(parsed["errors"])) {
            messages = Object.entries(parsed["errors"]).map(
              ([k, v]) => `${k}: ${String(v)}`,
            );
          }
        }
      } catch {
        // Non-JSON error body
      }
    }

    const detailParts: string[] = [];
    if (errorCode !== undefined) {
      detailParts.push(errorCode);
    }
    if (messages !== undefined && messages.length > 0) {
      detailParts.push(messages.join("; "));
    } else if (rawText.length > 0 && errorCode === undefined) {
      detailParts.push(rawText.slice(0, 300));
    }

    const summary =
      detailParts.length > 0
        ? `Shelly Cloud API error (HTTP ${response.status}): ${detailParts.join(" - ")}`
        : `Shelly Cloud API error (HTTP ${response.status})`;

    throw new ShellyApiError(summary, this.authKey, {
      statusCode: response.status,
      ...(errorCode !== undefined ? { errorCode } : {}),
      ...(messages !== undefined ? { messages } : {}),
    });
  }

  private buildV2Url(path: string): string {
    const params = new URLSearchParams({ auth_key: this.authKey });
    return `${this.serverUrl}${path}?${params.toString()}`;
  }

  /**
   * Lists all devices and their latest cloud status via POST /device/all_status.
   */
  async getAllDevicesStatus(): Promise<Record<string, Record<string, unknown>>> {
    const body = new URLSearchParams({ auth_key: this.authKey });
    const response = await this.requestWithRetry(
      `${this.serverUrl}/device/all_status`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: body.toString(),
      },
    );

    if (!response.ok) {
      await this.parseErrorResponse(response);
    }

    const payload: unknown = await response.json();
    if (!isRecord(payload)) {
      throw new ShellyApiError(
        "Unexpected non-object response from /device/all_status.",
        this.authKey,
        { statusCode: response.status },
      );
    }

    if (payload["isok"] === false) {
      const errors = isRecord(payload["errors"])
        ? Object.entries(payload["errors"]).map(([k, v]) => `${k}: ${String(v)}`)
        : undefined;
      throw new ShellyApiError(
        `Shelly Cloud returned isok=false for /device/all_status${errors ? `: ${errors.join("; ")}` : ""}`,
        this.authKey,
        {
          statusCode: response.status,
          ...(errors !== undefined ? { messages: errors } : {}),
        },
      );
    }

    const data = payload["data"];
    if (!isRecord(data) || !isRecord(data["devices_status"])) {
      return {};
    }

    const result: Record<string, Record<string, unknown>> = {};
    for (const [deviceId, status] of Object.entries(data["devices_status"])) {
      if (isRecord(status)) {
        result[deviceId] = status;
      }
    }
    return result;
  }

  /**
   * Fetches state/settings for 1 to 10 devices via POST /v2/devices/api/get.
   */
  async getDevicesV2(request: V2GetDevicesRequest): Promise<V2DeviceState[]> {
    if (request.ids.length === 0 || request.ids.length > 10) {
      throw new Error("Shelly Cloud v2 getDevices requires between 1 and 10 device IDs.");
    }

    const payload: Record<string, unknown> = {
      ids: [...request.ids],
    };

    // Shelly Cloud v2 expects: { select: [...], pick: { status: [...], settings: [...] } }.
    // Empty pick lists are dropped (Shelly would otherwise treat them as "fetch all" or fail),
    // and a picked section is always added to `select` so it is never silently ignored.
    const pickStatus = uniqueKeys(request.pick?.status);
    const pickSettings = uniqueKeys(request.pick?.settings);
    const select = new Set<"status" | "settings">(request.select ?? []);
    const pickObj: Record<string, string[]> = {};
    if (pickStatus.length > 0) {
      pickObj["status"] = pickStatus;
      select.add("status");
    }
    if (pickSettings.length > 0) {
      pickObj["settings"] = pickSettings;
      select.add("settings");
    }
    if (select.size > 0) {
      payload["select"] = [...select];
    }
    if (Object.keys(pickObj).length > 0) {
      payload["pick"] = pickObj;
    }

    const response = await this.requestWithRetry(
      this.buildV2Url("/v2/devices/api/get"),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(payload),
      },
    );

    if (!response.ok) {
      await this.parseErrorResponse(response);
    }

    const body: unknown = await response.json();
    if (!Array.isArray(body)) {
      throw new ShellyApiError(
        "Unexpected non-array response from /v2/devices/api/get.",
        this.authKey,
        { statusCode: response.status },
      );
    }

    // Defensive client-side filtering: guarantees only the requested top-level keys are
    // returned even if the cloud server ignores or partially honors `pick`.
    return (body as V2DeviceState[]).map((state) =>
      applyV2Pick(state, pickStatus, pickSettings),
    );
  }

  /**
   * Controls a switch/relay/plug via POST /v2/devices/api/set/switch.
   */
  async setSwitch(
    params: SwitchCommand & { readonly id: string; readonly channel?: number },
  ): Promise<void> {
    const body: Record<string, unknown> = {
      id: params.id,
      channel: params.channel ?? 0,
      on: params.on,
    };
    if (params.toggle_after !== undefined) {
      body["toggle_after"] = params.toggle_after;
    }

    const response = await this.requestWithRetry(
      this.buildV2Url("/v2/devices/api/set/switch"),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
      },
    );

    if (!response.ok) {
      await this.parseErrorResponse(response);
    }
  }

  /**
   * Controls a light/dimmer/RGBW device via POST /v2/devices/api/set/light.
   */
  async setLight(
    params: LightCommand & { readonly id: string; readonly channel?: number },
  ): Promise<void> {
    validateLightCommand(params);

    const body: Record<string, unknown> = {
      id: params.id,
      channel: params.channel ?? 0,
    };
    if (params.on !== undefined) body["on"] = params.on;
    if (params.toggle_after !== undefined) body["toggle_after"] = params.toggle_after;
    if (params.mode !== undefined) body["mode"] = params.mode;
    if (params.temperature !== undefined) body["temperature"] = params.temperature;
    if (params.brightness !== undefined) body["brightness"] = params.brightness;
    if (params.red !== undefined) body["red"] = params.red;
    if (params.green !== undefined) body["green"] = params.green;
    if (params.blue !== undefined) body["blue"] = params.blue;
    if (params.white !== undefined) body["white"] = params.white;
    if (params.gain !== undefined) body["gain"] = params.gain;
    if (params.effect !== undefined) body["effect"] = params.effect;

    const response = await this.requestWithRetry(
      this.buildV2Url("/v2/devices/api/set/light"),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
      },
    );

    if (!response.ok) {
      await this.parseErrorResponse(response);
    }
  }

  /**
   * Controls a cover/roller device via POST /v2/devices/api/set/cover.
   */
  async setCover(
    params: CoverCommand & { readonly id: string; readonly channel?: number },
  ): Promise<void> {
    validateCoverCommand(params);

    const body: Record<string, unknown> = {
      id: params.id,
      channel: params.channel ?? 0,
    };
    if (params.position !== undefined) body["position"] = params.position;
    if (params.duration !== undefined) body["duration"] = params.duration;
    if (params.relative !== undefined) body["relative"] = params.relative;
    if (params.slatPosition !== undefined) body["slatPosition"] = params.slatPosition;
    if (params.slatRelative !== undefined) body["slatRelative"] = params.slatRelative;

    const response = await this.requestWithRetry(
      this.buildV2Url("/v2/devices/api/set/cover"),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
      },
    );

    if (!response.ok) {
      await this.parseErrorResponse(response);
    }
  }

  /**
   * Controls groups of switches, covers, and/or lights via POST /v2/devices/api/set/groups.
   */
  async setGroups(params: GroupControlRequest): Promise<GroupControlResponse> {
    if (
      params.switch === undefined &&
      params.cover === undefined &&
      params.light === undefined
    ) {
      throw new Error(
        "Group control requires at least one of 'switch', 'cover', or 'light'.",
      );
    }
    if (params.cover !== undefined) {
      validateCoverCommand(params.cover.command);
    }
    if (params.light !== undefined) {
      validateLightCommand(params.light.command);
    }

    const response = await this.requestWithRetry(
      this.buildV2Url("/v2/devices/api/set/groups"),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(params),
      },
    );

    if (!response.ok) {
      await this.parseErrorResponse(response);
    }

    const text = await response.text();
    if (text.trim().length === 0) {
      return {};
    }

    try {
      const parsed: unknown = JSON.parse(text);
      if (isRecord(parsed) && isRecord(parsed["failedCommands"])) {
        const failedCommands: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed["failedCommands"])) {
          failedCommands[k] = String(v);
        }
        return { failedCommands };
      }
    } catch {
      // Some 200 OK responses have empty or non-JSON bodies
    }

    return {};
  }
}
