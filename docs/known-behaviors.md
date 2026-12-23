# Known Shelly Cloud Behaviors & Quirks

A growing field guide to real-world behaviors of the [Shelly Cloud Control API](https://shelly-api-docs.shelly.cloud/cloud-control-api/) as seen through this MCP server during live testing. These are observations, not guarantees: Shelly can change cloud behavior or firmware at any time. If you see something new, please add an entry (or open an issue).

Each entry follows the same shape: **what you see**, **why (as far as we know)** and **what to do**.

## Contents

- [Transient `DEVICE_FAILED_COMMAND`](#transient-device_failed_command)
- [`toggle` latency and stale state](#toggle-latency-and-stale-state)
- [Power telemetry (`apower`) lag](#power-telemetry-apower-lag)
- [`pick` vs `pick_status` / `pick_settings`](#pick-vs-pick_status--pick_settings)
- [Group control returns aggregate results](#group-control-returns-aggregate-results)
- [Rate limits and batching](#rate-limits-and-batching)
- [Deep-sleep and battery devices](#deep-sleep-and-battery-devices)
- [Cached `cloud.connected` and `ws.connected`](#cached-cloudconnected-and-wsconnected)
- [Cutting power to a device that powers other hardware](#cutting-power-to-a-device-that-powers-other-hardware)
- [Official MCP Registry listing is in preview](#official-mcp-registry-listing-is-in-preview)

## Transient `DEVICE_FAILED_COMMAND`

- **What you see:** a control call (`shelly_control_switch`, or `shelly_control_group` with `failed_count > 0`) fails with `HTTP 400: DEVICE_FAILED_COMMAND`, even though the cached status still reports `online: 1` and `cloud.connected: true`. Read calls keep working, and the device's settings look normal (cloud enabled, no lock or protection).
- **Why:** Shelly Cloud forwards the command to the device over the device's own cloud WebSocket. While that WebSocket is reconnecting (for example after a brief Wi-Fi hiccup), the cloud cannot deliver the command, but the cached status has not caught up yet.
- **Seen on:** Shelly Plug S Gen3 (`S3PL-00112EU`). It rejected every control command for a few minutes, then accepted the same commands (both the v2 `/v2/devices/api/set/switch` and v1 `/device/relay/control` endpoints) without any change on our side. In a later full re-test (off, on, toggle, `toggle_after`, and group on/off) all commands succeeded.
- **What to do:** wait a few seconds and retry once. If it keeps failing, check the device's Wi-Fi and firmware before assuming a bug in the client. Never treat a single `DEVICE_FAILED_COMMAND` as proof the device ignored the command, and never assume it was applied: read the status afterwards.

## `toggle` latency and stale state

- **What you see:** `shelly_control_switch` with `action: "toggle"` takes roughly 2 to 5 seconds, and occasionally longer (we measured ~12 s once).
- **Why:** the v2 switch endpoint only accepts an explicit boolean (`on: true` or `false`). The server first reads the current state, then sends the opposite command: two rate-limited calls. If the state cannot be determined the call returns an error instead of guessing.
- **Stale cache:** the state read comes from Shelly Cloud's cached status. If you changed the output a moment earlier (about 10 s or less), the cache can still show the old value. In one test, a `toggle` sent shortly after an explicit `on` reported `previous_on: false` and "toggled" to `on`, so nothing changed. The same `toggle` a little later correctly reported `previous_on: true` and switched off.
- **What to do:** when you know the target state, use `action: "on"` or `"off"` (about 0.5 s and idempotent). Use `toggle` only when the previous state is unknown, leave a few seconds after any earlier change, and check `previous_on` in the response.

## Power telemetry (`apower`) lag

- **What you see:** right after switching a load on or off, `output` updates immediately but `apower`, `current` and energy counters still show the previous load.
- **Why:** cloud status is updated asynchronously from the device's own metering reports, which arrive every few seconds.
- **What to do:** wait several seconds (5 to 10) before reading live wattage, and use `_updated` / `ts` in the status to see how fresh a reading is.

## `pick` vs `pick_status` / `pick_settings`

- **What you see:** passing a raw `pick` path such as `temperature:0.tC` returns a response with no `status` section at all.
- **Why:** the v2 API treats `pick` paths as rooted at the top-level section, so they need the section prefix (for example `status.temperature:0.tC` or `settings.cloud`).
- **What to do:** prefer `pick_status` and `pick_settings`, which add the right prefix for you. If you pass raw `pick` paths, always include `status.` or `settings.`.

## Group control returns aggregate results

- **What you see:** `shelly_control_group` returns `ok`, `failed_count` and `failed_commands`, but not the resulting state of each device.
- **Why:** the group endpoint only acknowledges that commands were accepted for delivery.
- **What to do:** treat `failed_count: 0` as "accepted", not "applied". When you need to confirm states, follow with `shelly_get_devices_status` (up to 10 devices per call) after a short wait.

## Rate limits and batching

- **What you see:** HTTP 429 responses, or calls that take about a second longer than expected.
- **Why:** Shelly Cloud allows about 1 request per second per account, shared by every client using the same Cloud Authorization Key (this server, the Shelly app integrations, other scripts).
- **What to do:** the server paces requests and retries 429s automatically, but each retry costs time. Prefer batch tools: `shelly_get_devices_status` (up to 10 devices) and `shelly_control_group` (many outputs in one call) instead of many single calls. Avoid running several MCP clients with the same key in parallel.

## Deep-sleep and battery devices

- **What you see:** battery sensors (for example Flood Gen4 and Shelly BLU sensors and buttons) return old values, and `_updated` can be hours old.
- **Why:** they sleep most of the time and only report when they wake (on a timer or an event). The cloud serves the last cached values in between. They also cannot receive commands while asleep.
- **What to do:** read `_updated` (or the device's own timestamp) before trusting a value, do not poll these devices expecting fresh data, and expect BLU devices to be reported through a Shelly gateway device rather than directly.

## Cached `cloud.connected` and `ws.connected`

- **What you see:** a mains-powered device can show `cloud.connected: true` together with `ws.connected: false` (and `mqtt.connected: false`) in the same status.
- **Why:** these flags come from the cached status snapshot and are not a live connectivity test. `ws` refers to the device's outbound WebSocket integration, not necessarily the cloud channel.
- **What to do:** do not use these flags to predict whether a command will succeed. The reliable check is to send the command and verify the result.

## Cutting power to a device that powers other hardware

- **What you see:** switching off a smart plug that feeds a microcontroller, router or controller powers it down. When it is switched back on, the hardware does a cold boot ("power-on event" reset reason, uptime restarting near 0) and takes roughly 15 to 30 seconds to reconnect to its own network or integrations. Its connectivity entity in a home-automation system can also lag behind the real state.
- **What to do:** treat this as the expected effect of the command, not a fault. After restoring power, wait at least 30 seconds, then confirm the downstream hardware is back (fresh short uptime plus a connectivity check). Do not test this kind of load without the owner's explicit approval.

## Official MCP Registry listing is in preview

- **What you see:** the `io.github.MiguelTVMS/shelly-cloud-mcp` entry on [registry.modelcontextprotocol.io](https://registry.modelcontextprotocol.io) may briefly disappear or lag behind the latest npm version.
- **Why:** the Official MCP Registry is still in preview and may reset data or ship breaking changes before general availability. Each release publishes `server.json` only after the matching npm version is live.
- **What to do:** install from npm (`npx -y shelly-cloud-mcp`) as usual. If the listing is missing after a reset, re-run the Release workflow for the latest tag or publish `server.json` manually with `mcp-publisher`.
