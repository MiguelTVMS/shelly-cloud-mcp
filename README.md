# Shelly Cloud MCP Server & Marketplace Plugin

[![npm version](https://img.shields.io/npm/v/shelly-cloud-mcp)](https://www.npmjs.com/package/shelly-cloud-mcp)
[![CI](https://github.com/MiguelTVMS/shelly-cloud-mcp/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/MiguelTVMS/shelly-cloud-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/node/v/shelly-cloud-mcp)](https://www.npmjs.com/package/shelly-cloud-mcp)
[![MCP Registry](https://img.shields.io/badge/MCP%20Registry-io.github.MiguelTVMS%2Fshelly--cloud--mcp-blue)](https://registry.modelcontextprotocol.io/v0/servers?search=io.github.MiguelTVMS/shelly-cloud-mcp)
[![MiguelTVMS/shelly-cloud-mcp MCP server](https://glama.ai/mcp/servers/MiguelTVMS/shelly-cloud-mcp/badges/score.svg)](https://glama.ai/mcp/servers/MiguelTVMS/shelly-cloud-mcp)

[![Shelly Cloud (unofficial) MCP server](https://mcprush.com/badge/shelly-cloud-unofficial-mcp/card.svg)](https://mcprush.com/to/shelly-cloud-unofficial-mcp?ref=badge)

An open-source (MIT) [Model Context Protocol (MCP)](https://modelcontextprotocol.io) server and Grok Bot / Cursor marketplace plugin for controlling and monitoring **Shelly** Gen1, Gen2, Gen3, Gen4, and BLU smart home devices from Claude Code, OpenAI Codex, Cursor, Claude Desktop, and Grok Bot via the official [Shelly Cloud Control API](https://shelly-api-docs.shelly.cloud/cloud-control-api/). Switch relays, dim lights, move covers, toggle plugs and power strips, and read energy meters and sensors, including popular models such as the Shelly 1PM, 2PM, Plug S, EM, Flood, and H&T.

> **Disclaimer:** This is an unofficial, community-maintained open-source project and is not affiliated with, endorsed by, or sponsored by Shelly Europe Ltd. "Shelly" is a trademark of Shelly Europe Ltd.

Listed on the [Official MCP Registry](https://registry.modelcontextprotocol.io) as `io.github.MiguelTVMS/shelly-cloud-mcp` (see [`server.json`](server.json)).

## Features

- **Read & telemetry tools:** List all devices, check online status, Wi-Fi RSSI, power consumption, sensor readings, single or batch (up to 10 devices) v2 status/settings, and available firmware updates.
- **Device control tools:** Control switches/relays/plugs (on/off/toggle with optional auto-revert timer), lights/dimmers/RGBW, covers/rollers (open/close/stop, position, relative move, slat tilt), and multi-device groups.
- **Built-in rate limiting & retry:** Automatically paces requests (>= 1.05s between calls) to stay within Shelly Cloud's 1 request/second per-account limit and politely retries HTTP `429` responses.
- **Secret hygiene:** Redacts `SHELLY_CLOUD_AUTH_KEY` from all error messages and logs. No secrets are stored in the repository.
- **Marketplace-ready plugin bundle:** Includes `.cursor-plugin/plugin.json`, `mcp.json`, `assets/logo.svg`, and `skills/shelly-cloud/SKILL.md`.

---

## Prerequisites: Get Your Shelly Cloud Credentials

1. Open [Shelly Smart Control](https://control.shelly.cloud/) (or the Shelly mobile app).
2. Go to **User Settings -> Authorization cloud key**.
3. Copy both values:
   - **Server URI** (e.g. `https://shelly-XX-eu.shelly.cloud`) -> `SHELLY_CLOUD_SERVER`
   - **Authorization Cloud Key** -> `SHELLY_CLOUD_AUTH_KEY`

> **Security note:** Never share your Authorization Cloud Key or commit it to git. Changing your Shelly account password rotates this key.

---

## Installation & Usage

### In Grok Bot / Cursor (Plugin or Custom MCP Connector)

When installing the marketplace plugin, Grok Bot / Cursor prompts for `SHELLY_CLOUD_SERVER` and `SHELLY_CLOUD_AUTH_KEY` from the plugin `variables` schema. The repository stores only `${VAR}` placeholders, never credential values.

Add the MCP server configuration (matches `mcp.json`):

```json
{
  "mcpServers": {
    "shelly-cloud": {
      "command": "npx",
      "args": ["-y", "shelly-cloud-mcp"],
      "env": {
        "SHELLY_CLOUD_SERVER": "https://shelly-XX-eu.shelly.cloud",
        "SHELLY_CLOUD_AUTH_KEY": "your-shelly-cloud-auth-key"
      }
    }
  }
}
```

### In OpenAI Codex

Add the server with the Codex CLI:

```bash
codex mcp add shelly-cloud \
  --env SHELLY_CLOUD_SERVER=https://shelly-XX-eu.shelly.cloud \
  --env SHELLY_CLOUD_AUTH_KEY=your-shelly-cloud-auth-key \
  -- npx -y shelly-cloud-mcp
```

Or edit `~/.codex/config.toml` directly:

```toml
[mcp_servers.shelly-cloud]
command = "npx"
args = ["-y", "shelly-cloud-mcp"]

[mcp_servers.shelly-cloud.env]
SHELLY_CLOUD_SERVER = "https://shelly-XX-eu.shelly.cloud"
SHELLY_CLOUD_AUTH_KEY = "your-shelly-cloud-auth-key"
```

Run `codex mcp list` (or `/mcp` inside Codex) to confirm the server is connected.

### In Claude Code

Add the server with the Claude Code CLI (use `--scope user` to make it available in every project, or `--scope project` to write a shared `.mcp.json`):

```bash
claude mcp add --transport stdio \
  --env SHELLY_CLOUD_SERVER=https://shelly-XX-eu.shelly.cloud \
  --env SHELLY_CLOUD_AUTH_KEY=your-shelly-cloud-auth-key \
  shelly-cloud -- npx -y shelly-cloud-mcp
```

Or add it to a project `.mcp.json` (Claude Code expands `${VAR}` from your shell environment, so the key stays out of git):

```json
{
  "mcpServers": {
    "shelly-cloud": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "shelly-cloud-mcp"],
      "env": {
        "SHELLY_CLOUD_SERVER": "${SHELLY_CLOUD_SERVER}",
        "SHELLY_CLOUD_AUTH_KEY": "${SHELLY_CLOUD_AUTH_KEY}"
      }
    }
  }
}
```

Run `claude mcp list` (or `/mcp` inside Claude Code) to confirm the server is connected.

### In Other MCP Clients (Cursor, Claude Desktop, Windsurf, VS Code, ...)

Most stdio MCP hosts accept the standard `mcpServers` JSON block (for example `~/.cursor/mcp.json`, `claude_desktop_config.json`, or `~/.codeium/windsurf/mcp_config.json`):

```json
{
  "mcpServers": {
    "shelly-cloud": {
      "command": "npx",
      "args": ["-y", "shelly-cloud-mcp"],
      "env": {
        "SHELLY_CLOUD_SERVER": "https://shelly-XX-eu.shelly.cloud",
        "SHELLY_CLOUD_AUTH_KEY": "your-shelly-cloud-auth-key"
      }
    }
  }
}
```

> **VS Code** uses a `servers` key instead of `mcpServers` in `.vscode/mcp.json`, with the same `command`, `args` and `env` fields plus `"type": "stdio"`.

For clients with a GUI form, use:

| Field | Value |
| --- | --- |
| Transport | `stdio` |
| Command | `npx` |
| Arguments | `-y shelly-cloud-mcp` |
| Env `SHELLY_CLOUD_SERVER` | Your Shelly Cloud Server URI |
| Env `SHELLY_CLOUD_AUTH_KEY` | Your Authorization Cloud Key |

Requires Node.js 20 or later on the machine running the client.

### Running Locally from Source

```bash
git clone https://github.com/MiguelTVMS/shelly-cloud-mcp.git
cd shelly-cloud-mcp
npm ci
npm run build

SHELLY_CLOUD_SERVER="https://shelly-XX-eu.shelly.cloud" \
SHELLY_CLOUD_AUTH_KEY="your-shelly-cloud-auth-key" \
node dist/index.js
```

---

## Tool Reference

### Read Tools (`readOnlyHint: true`)

| Tool | Endpoint | Description |
| --- | --- | --- |
| `shelly_list_devices` | `POST /device/all_status` | Lists all registered devices with online status, model/gen, Wi-Fi RSSI, firmware update flags, and key telemetry. Supports `online_only` and `include_raw`. |
| `shelly_get_device_status` | `POST /v2/devices/api/get` | Fetches full v2 status (and optional settings) for a single device. Use `pick` (or `pick_status`) and `pick_settings` to return only specific top-level keys, e.g. `pick: ["sys", "wifi", "switch:0"]`. |
| `shelly_get_devices_status` | `POST /v2/devices/api/get` | Batch-fetches status and/or settings for 1 to 10 devices in a single API call. Supports the same `pick` / `pick_status` / `pick_settings` filters. |
| `shelly_check_firmware_updates` | `POST /device/all_status` | Summarizes devices with pending stable (and optionally beta) firmware updates. |

### Control Tools (`readOnlyHint: false`)

| Tool | Endpoint | Description |
| --- | --- | --- |
| `shelly_control_switch` | `POST /v2/devices/api/set/switch` | Turn a switch/relay/plug `on`, `off`, or `toggle` on a given `channel` (default `0`) with optional `toggle_after` timer (seconds). |
| `shelly_control_light` | `POST /v2/devices/api/set/light` | Control a light/dimmer/RGBW (`on`, `toggle_after`, `mode`, `brightness`, `temperature`, `red`, `green`, `blue`, `white`, `gain`, `effect`). |
| `shelly_control_cover` | `POST /v2/devices/api/set/cover` | Control a cover/roller (`position`: `open`/`close`/`stop` or `0-100`, `duration`, `relative`, `slatPosition`, `slatRelative`). |
| `shelly_control_group` | `POST /v2/devices/api/set/groups` | Control groups of switches, covers, and/or lights in one request using `<ID>_<CHANNEL>` targets. |

### Verified Hardware & Test Coverage

The server is built against the [Shelly Cloud Control API](https://shelly-api-docs.shelly.cloud/cloud-control-api/) and has been tested as follows:

- **Live-verified switch & group control (`shelly_control_switch`, `shelly_control_group`):** `on`, `off`, `toggle`, `toggle_after` auto-revert and switch groups, with every state change cross-checked in Home Assistant and Shelly Cloud:
  - Shelly 1PM Gen4 (`S4SW-001P16EU`, `switch:0`)
  - Shelly 2PM Gen4 (`S4SW-002P16EU`): multi-channel (`channel: 0` and `1`) and multi-target groups
  - Shelly 2PM Gen3 (`S3SW-002P16EU`): multi-channel (`channel: 0` and `1`) and multi-target groups
  - Shelly 1PM Mini Gen4 (`S4SW-001P8EU`, `switch:0`) including groups
  - Shelly Plug S Gen3 (`S3PL-00112EU`, `switch:0`) including groups
- **Live-verified read & telemetry (`shelly_list_devices`, `shelly_get_device_status`, `shelly_get_devices_status`, `shelly_check_firmware_updates`):**
  - Shelly Power Strip 4 Gen4 (`S4PL-00416EU`)
  - Shelly EM Gen3 (`S3EM-002CXCEU`): `shelly_list_devices` summarizes `em1:*` (power, apparent power, current, voltage, power factor, frequency) and `em1data:*` (total active and returned energy)
  - Shelly I4 Gen3 (`S3SN-0024X`): `shelly_list_devices` summarizes each `input:*` state
  - Shelly Flood Gen4 (`S4SN-0071A`): `shelly_list_devices` summarizes `flood:*` alarm, mute and alarm mode, plus battery
  - Shelly BLU H&T (`SBHT-203C`): temperature, humidity and battery
  - Shelly BLU Button1 (`SBBT-002C`): battery, firmware and last button event
- **Unit-tested with mocked API responses (community feedback welcome):**
  - `shelly_control_light` (dimmers / lights), `shelly_control_cover` (rollers / covers, slat tilt), and Gen1 relays. If you test these on physical hardware and spot any quirks, please open an issue or PR!

### Known API Behaviors & Performance Notes

Shelly Cloud has a few quirks worth knowing about (`toggle` latency and stale state, transient `DEVICE_FAILED_COMMAND` errors, power telemetry lag, the 1 request/second rate limit, deep-sleep sensors and more). They are collected in [`docs/known-behaviors.md`](docs/known-behaviors.md). The short version: prefer explicit `on`/`off` over `toggle`, batch with `shelly_get_devices_status` and `shelly_control_group`, and retry once if a command fails transiently.

---

## Development & Verification

Requires **Node.js >= 20**.

```bash
npm ci
npm run typecheck
npm run lint
npm run build
npm run test:coverage
npm run smoke
```

Tests run on [Vitest](https://vitest.dev) with V8 coverage. `npm run test:coverage` enforces a **90% minimum** for statements, branches, functions and lines (the suite currently exceeds 99%). A committed `pre-push` git hook (`.githooks/pre-push`, enabled automatically by `npm install`) runs lint, typecheck, coverage-gated tests and build before every push.

### Contributing & GitFlow

This repository uses **GitFlow**: `develop` is the default branch for ongoing work and `main` always holds the latest stable release. See [CONTRIBUTING.md](./CONTRIBUTING.md) for branch naming, PR guidelines, and release steps.

### Testing Instructions for Marketplace Reviewers

1. **Automated test suite (no Shelly account required):**
   Run `npm ci && npm run typecheck && npm run build && npm run test:coverage`. All unit and in-memory MCP protocol tests use mocked HTTP responses and verify URL normalization, secret redaction, rate limiting, HTTP 429 retry, and all 8 MCP tools.
2. **Stdio MCP smoke test:**
   Start `SHELLY_CLOUD_SERVER=https://shelly-1-eu.shelly.cloud SHELLY_CLOUD_AUTH_KEY=dummy node dist/index.js` and send JSON-RPC `initialize` followed by `tools/list` over stdio to confirm all 8 tools and their annotations are advertised cleanly.
3. **Live Shelly Cloud verification (optional):**
   Configure `SHELLY_CLOUD_SERVER` and `SHELLY_CLOUD_AUTH_KEY` from a Shelly Cloud account, call `shelly_list_devices` to inspect devices, and test `shelly_get_device_status` or `shelly_control_switch` against a test plug/relay.

---

## License

MIT License — see [LICENSE](./LICENSE).
