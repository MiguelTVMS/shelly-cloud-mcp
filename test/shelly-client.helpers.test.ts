import { describe, expect, it } from "vitest";
import {
  applyV2Pick,
  extractSwitchOutputState,
  summarizeDeviceFromAllStatus,
  validateCoverCommand,
  validateLightCommand,
} from "../src/shelly-client.js";
import type { LightCommand, V2DeviceState } from "../src/shelly-client.js";

describe("validateCoverCommand", () => {
  it("accepts valid commands", () => {
    for (const command of [
      { position: "open" as const },
      { position: "close" as const, duration: 5 },
      { position: "stop" as const, duration: 1 },
      { position: 0 },
      { relative: -10 },
      { slatPosition: 20 },
      { slatRelative: 5 },
      { position: 50, slatPosition: 10 },
    ]) {
      expect(() => validateCoverCommand(command)).not.toThrow();
    }
  });

  it("rejects conflicting and incomplete commands", () => {
    expect(() => validateCoverCommand({ position: 10, relative: 5 })).toThrow(/both 'position' and 'relative'/);
    expect(() => validateCoverCommand({ slatPosition: 10, slatRelative: 5 })).toThrow(/both 'slatPosition' and 'slatRelative'/);
    expect(() => validateCoverCommand({ duration: 5 })).toThrow(/only valid when 'position'/);
    expect(() => validateCoverCommand({ position: 40, duration: 5 })).toThrow(/only valid when 'position'/);
    expect(() => validateCoverCommand({ position: "open", duration: 0 })).toThrow(/greater than 0/);
    expect(() => validateCoverCommand({})).toThrow(/at least one of/);
  });
});

describe("validateLightCommand", () => {
  const params: LightCommand[] = [
    { on: false },
    { toggle_after: 1 },
    { mode: "white" },
    { temperature: 3000 },
    { brightness: 0 },
    { red: 0 },
    { green: 0 },
    { blue: 0 },
    { white: 0 },
    { gain: 0 },
    { effect: 0 },
  ];

  it.each(params)("accepts a command whose only parameter is %o", (command) => {
    expect(() => validateLightCommand(command)).not.toThrow();
  });

  it("rejects an empty command", () => {
    expect(() => validateLightCommand({})).toThrow(/requires 'on' or at least one lighting parameter/);
  });
});

describe("applyV2Pick", () => {
  const state: V2DeviceState = {
    id: "d",
    online: 1,
    status: { a: 1, b: 2 },
    settings: { x: 1, y: 2 },
  };

  it("returns sections untouched without pick lists", () => {
    expect(applyV2Pick(state, [], [])).toEqual(state);
  });

  it("restricts only the section that has a pick list", () => {
    expect(applyV2Pick(state, ["a"], [])).toEqual({ ...state, status: { a: 1 } });
    expect(applyV2Pick(state, [], ["y"])).toEqual({ ...state, settings: { y: 2 } });
  });

  it("drops a section when none of its picked keys exist", () => {
    const result = applyV2Pick(state, ["zzz"], ["nope"]);
    expect(result).toEqual({ id: "d", online: 1 });
    expect("status" in result).toBe(false);
  });

  it("handles states without status or settings", () => {
    expect(applyV2Pick({ id: "d", online: 0 }, ["a"], ["x"])).toEqual({ id: "d", online: 0 });
  });
});

describe("extractSwitchOutputState", () => {
  const base = { id: "d", online: 1 } as const;

  it("returns undefined without a status object", () => {
    expect(extractSwitchOutputState({ ...base }, 0)).toBeUndefined();
  });

  it("reads Gen2+ switch output per channel", () => {
    const device = { ...base, status: { "switch:0": { output: false }, "switch:1": { output: true } } };
    expect(extractSwitchOutputState(device, 0)).toBe(false);
    expect(extractSwitchOutputState(device, 1)).toBe(true);
  });

  it("falls back to Gen1 relays when Gen2 output is not boolean", () => {
    const device = { ...base, status: { "switch:0": { output: "yes" }, relays: [{ ison: true }] } };
    expect(extractSwitchOutputState(device, 0)).toBe(true);
  });

  it("returns undefined for malformed or missing relays", () => {
    expect(extractSwitchOutputState({ ...base, status: { relays: [{ ison: "x" }] } }, 0)).toBeUndefined();
    expect(extractSwitchOutputState({ ...base, status: { relays: ["bad"] } }, 0)).toBeUndefined();
    expect(extractSwitchOutputState({ ...base, status: { relays: [{ ison: true }] } }, 3)).toBeUndefined();
    expect(extractSwitchOutputState({ ...base, status: { relays: "nope" } }, 0)).toBeUndefined();
    expect(extractSwitchOutputState({ ...base, status: {} }, 0)).toBeUndefined();
  });
});

describe("summarizeDeviceFromAllStatus", () => {
  it("produces a minimal offline summary for an empty payload", () => {
    expect(summarizeDeviceFromAllStatus("x", {})).toEqual({
      id: "x",
      online: false,
      firmware: { hasStableUpdate: false, hasBetaUpdate: false },
      telemetry: {},
    });
  });

  it("resolves online state from _dev_info, top-level online, then cloud.connected", () => {
    expect(summarizeDeviceFromAllStatus("x", { _dev_info: { online: true } }).online).toBe(true);
    expect(summarizeDeviceFromAllStatus("x", { online: true }).online).toBe(true);
    expect(summarizeDeviceFromAllStatus("x", { cloud: { connected: true } }).online).toBe(true);
    expect(summarizeDeviceFromAllStatus("x", { cloud: "weird" }).online).toBe(false);
  });

  it("extracts identity, network and generation details from both layouts", () => {
    const gen2 = summarizeDeviceFromAllStatus("g2", {
      _dev_info: { online: true, code: "S4SW", type: "relay", gen: 4, name: "Kitchen" },
      wifi: { sta_ip: "10.0.0.5", rssi: -55 },
    });
    expect(gen2).toMatchObject({ code: "S4SW", type: "relay", gen: "G4", name: "Kitchen", ip: "10.0.0.5", rssi: -55 });

    const gen1 = summarizeDeviceFromAllStatus("g1", {
      code: "SHSW-1",
      type: "relay",
      gen: "G1",
      name: "Old",
      wifi_sta: { ip: "10.0.0.6", rssi: -70 },
    });
    expect(gen1).toMatchObject({ code: "SHSW-1", type: "relay", gen: "G1", name: "Old", ip: "10.0.0.6", rssi: -70 });

    expect(summarizeDeviceFromAllStatus("odd", { gen: true }).gen).toBeUndefined();
  });

  it("derives firmware info from sys.available_updates (stable, beta and test channels)", () => {
    const stableAndBeta = summarizeDeviceFromAllStatus("a", {
      sys: { fw_ver: "1.0.0", available_updates: { stable: { version: "1.1.0" }, beta: { version: "1.2.0-beta" } } },
    });
    expect(stableAndBeta.firmware).toEqual({
      currentVersion: "1.0.0",
      stableVersion: "1.1.0",
      betaVersion: "1.2.0-beta",
      hasStableUpdate: true,
      hasBetaUpdate: true,
    });

    const testChannel = summarizeDeviceFromAllStatus("b", { sys: { available_updates: { test: { version: "9.9" } } } });
    expect(testChannel.firmware).toMatchObject({ betaVersion: "9.9", hasBetaUpdate: true, hasStableUpdate: false });

    const none = summarizeDeviceFromAllStatus("c", { sys: { available_updates: {} } });
    expect(none.firmware).toEqual({ hasStableUpdate: false, hasBetaUpdate: false });
  });

  it("derives Gen1 firmware info from update and fw_ver", () => {
    const withUpdate = summarizeDeviceFromAllStatus("a", {
      update: { has_update: true, new_version: "2.0", old_version: "1.9" },
    });
    expect(withUpdate.firmware).toEqual({
      currentVersion: "1.9",
      stableVersion: "2.0",
      hasStableUpdate: true,
      hasBetaUpdate: false,
    });

    const noUpdate = summarizeDeviceFromAllStatus("b", { fw_ver: "1.0", update: { has_update: false } });
    expect(noUpdate.firmware).toEqual({ currentVersion: "1.0", hasStableUpdate: false, hasBetaUpdate: false });

    const noOldVersion = summarizeDeviceFromAllStatus("c", { update: { has_update: false } });
    expect(noOldVersion.firmware.currentVersion).toBeUndefined();
  });

  it("collects Gen2+ component telemetry", () => {
    const summary = summarizeDeviceFromAllStatus("t", {
      "switch:0": { output: true, apower: 12.5, voltage: 230, current: 0.05, temperature: { tC: 40 } },
      "switch:1": { foo: "bar" },
      "light:0": { output: false, brightness: 30, apower: 3 },
      "light:1": {},
      "cover:0": { state: "open", current_pos: 100, apower: 0 },
      "cover:1": {},
      "temperature:0": { tC: 21.5 },
      "temperature:1": { tC: "hot" },
      "humidity:0": { rh: 55 },
      "humidity:1": { rh: "wet" },
      "devicepower:0": { battery: { percent: 88 } },
      "devicepower:1": { battery: {} },
      "ignored:0": { a: 1 },
      scalar: 5,
    });
    expect(summary.telemetry).toEqual({
      "switch:0": { output: true, apower_w: 12.5, voltage_v: 230, current_a: 0.05, temp_c: 40 },
      "light:0": { output: false, brightness: 30, apower_w: 3 },
      "cover:0": { state: "open", position: 100, apower_w: 0 },
      "temperature:0": { temp_c: 21.5 },
      "humidity:0": { rh_pct: 55 },
      "devicepower:0": { battery_pct: 88 },
    });
  });

  it("collects Gen1 array and sensor telemetry", () => {
    const summary = summarizeDeviceFromAllStatus("g1", {
      relays: [{ ison: true }, "bad"],
      meters: [{ power: 4.2 }, null],
      lights: [{ ison: true, brightness: 70 }, 3],
      rollers: [{ state: "stop", current_pos: 20 }, []],
      tmp: { tC: 19 },
      hum: { value: 44 },
      bat: { value: 91 },
    });
    expect(summary.telemetry).toEqual({
      relays: [{ channel: 0, ison: true }, { channel: 1 }],
      meters: [{ channel: 0, power_w: 4.2 }, { channel: 1 }],
      lights: [{ channel: 0, ison: true, brightness: 70 }, { channel: 1 }],
      rollers: [{ channel: 0, state: "stop", current_pos: 20 }, { channel: 1 }],
      temperature: { temp_c: 19 },
      humidity: { rh_pct: 44 },
      battery: { battery_pct: 91 },
    });
  });

  it("ignores Gen1 sensor objects with non-numeric values", () => {
    const summary = summarizeDeviceFromAllStatus("g1", { tmp: { tC: "x" }, hum: { value: "y" }, bat: { value: "z" } });
    expect(summary.telemetry).toEqual({});
  });
});

describe("summarizeDeviceFromAllStatus energy meter, input and flood telemetry", () => {
  it("summarizes em1 channels with unit-suffixed numeric fields only", () => {
    const { telemetry } = summarizeDeviceFromAllStatus("em", {
      "em1:0": {
        id: 0,
        act_power: 1637.2,
        aprt_power: 1735.4,
        current: 7.347,
        voltage: 234.8,
        pf: 0.93,
        freq: 50,
        calibration: "factory",
      },
      "em1:1": { id: 1, act_power: 0, current: "n/a", voltage: null },
      "em1:2": { id: 2, calibration: "factory" },
    });
    expect(telemetry).toEqual({
      "em1:0": {
        act_power_w: 1637.2,
        aprt_power_va: 1735.4,
        current_a: 7.347,
        voltage_v: 234.8,
        pf: 0.93,
        freq_hz: 50,
      },
      "em1:1": { act_power_w: 0 },
    });
  });

  it("summarizes em1data cumulative energy and skips empty or non-numeric entries", () => {
    const { telemetry } = summarizeDeviceFromAllStatus("em", {
      "em1data:0": { id: 0, total_act_energy: 5950764.5, total_act_ret_energy: 463.89 },
      "em1data:1": { id: 1, total_act_energy: 12 },
      "em1data:2": { id: 2, total_act_energy: "oops", total_act_ret_energy: null },
      "em1data:3": "not-a-record",
    });
    expect(telemetry).toEqual({
      "em1data:0": { total_act_energy_wh: 5950764.5, total_act_ret_energy_wh: 463.89 },
      "em1data:1": { total_act_energy_wh: 12 },
    });
  });

  it("summarizes digital and analog inputs and keeps null inputs out of the summary", () => {
    const { telemetry } = summarizeDeviceFromAllStatus("i4", {
      "input:0": { id: 0, state: true },
      "input:1": { id: 1, state: false },
      "input:2": { id: 2, state: null, percent: 42.5 },
      "input:3": { id: 3, state: true, percent: 10 },
      "input:4": { id: 4, state: null, percent: null, errors: [] },
      "input:5": { id: 5, state: "high", percent: "50" },
    });
    expect(telemetry).toEqual({
      "input:0": { state: true },
      "input:1": { state: false },
      "input:2": { percent: 42.5 },
      "input:3": { state: true, percent: 10 },
    });
  });

  it("summarizes flood sensor alarm, mute and alarm mode when present", () => {
    const { telemetry } = summarizeDeviceFromAllStatus("flood", {
      "flood:0": { id: 0, alarm: false, mute: false, _alarm_mode: "rain" },
      "flood:1": { id: 1, alarm: true },
      "flood:2": { id: 2, alarm: "yes", mute: 1, _alarm_mode: 5 },
    });
    expect(telemetry).toEqual({
      "flood:0": { alarm: false, mute: false, alarm_mode: "rain" },
      "flood:1": { alarm: true },
    });
  });
});
