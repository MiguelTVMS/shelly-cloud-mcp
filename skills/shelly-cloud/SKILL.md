---
name: shelly-cloud
description: Monitor and control Shelly smart home devices through the Shelly Cloud MCP server. Use when checking device online state, power telemetry, firmware updates, or controlling switches, lights, covers, and device groups.
---

# Shelly Cloud

Use the `shelly-cloud` MCP tools to inspect and control Shelly Gen1, Gen2, Gen3, and Gen4 devices connected to Shelly Cloud.

## Workflow & Safety Guidelines

1. **Inspect before changing state:** Call `shelly_list_devices` or `shelly_get_device_status` first when you do not already know a device's ID, channel, or current state.
2. **Confirm physical changes:** Before toggling switches/relays, changing lights, or moving covers/rollers, confirm the target device and intended action with the user unless they explicitly asked for that exact change.
3. **Respect the 1 request/second rate limit:** Shelly Cloud enforces a 1 request/second limit per account. The MCP server automatically paces requests and retries HTTP 429 responses, so prefer batch calls (`shelly_get_devices_status` for up to 10 devices, `shelly_control_group` for multiple outputs) over many individual calls.
4. **Never expose secrets:** Never echo or log `SHELLY_CLOUD_AUTH_KEY`.
5. **Prefer explicit `on`/`off` over `toggle`:** Shelly Cloud's v2 switch endpoint has no native toggle, so `action: "toggle"` makes two rate-limited calls (~2 to 5s). When you already know the desired state, pass `on` or `off` directly. Also expect instantaneous power readings (`apower`) to lag a few seconds behind output state changes.

For more Shelly Cloud quirks (transient `DEVICE_FAILED_COMMAND`, stale state on `toggle`, `pick` prefixes, deep-sleep sensors), see `docs/known-behaviors.md` in the repository.
