# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

GitHub Releases include the section of this file that matches the release tag, followed by GitHub's auto-generated list of merged changes. Older releases (before `v0.1.3`) are not backfilled here; see their [GitHub Releases](https://github.com/MiguelTVMS/shelly-cloud-mcp/releases).

## [Unreleased]

### Added

- Plugin `variables` JSON Schema in `.cursor-plugin/plugin.json` declaring `SHELLY_CLOUD_SERVER` and `SHELLY_CLOUD_AUTH_KEY` for Grok Bot / Cursor marketplace install, plus a unit test that checks plugin manifest integrity.

### Changed

- Marketplace plugin author name set to João Miguel Marques Silva.

## [0.1.6] - 2026-12-23

### Added

- Official MCP Registry listing as `io.github.MiguelTVMS/shelly-cloud-mcp`: new `server.json` (schema `2025-12-11`, npm package, stdio transport, `SHELLY_CLOUD_SERVER` and secret `SHELLY_CLOUD_AUTH_KEY` environment variables) and `mcpName` in `package.json` for npm ownership verification.
- Release workflow publishes to the MCP Registry after npm, using a pinned, Sigstore-verified `mcp-publisher` (`v1.8.28`) and GitHub OIDC login (no secrets). The tag/version check now also covers `server.json`.
- `glama.json` declaring the Glama maintainers (`MiguelTVMS`, `KrennicMS`).

### Changed

- README badges for the Official MCP Registry and the Glama server score.

## [0.1.5] - 2026-12-23

### Changed

- README badges (npm version, CI, license, Node.js) and a clearer intro covering supported Shelly devices and MCP clients; expanded npm `keywords` and an unofficial note in the `package.json` description for better discoverability.

## [0.1.4] - 2026-12-23

### Added

- README setup instructions for OpenAI Codex (`codex mcp add` and `~/.codex/config.toml`), Claude Code (`claude mcp add` and `.mcp.json`), and generic stdio MCP clients (standard `mcpServers` JSON and GUI form fields).

### Changed

- Release workflow now publishes to npm with npm Trusted Publishing (OIDC) and provenance (`npm publish --provenance --access public`) on Node.js 24 with the latest npm, replacing the `NPM_TOKEN` secret.

## [0.1.3] - 2026-12-23

### Added

- `shelly_list_devices` now summarizes energy meter telemetry (`em1:*` power, apparent power, current, voltage, power factor, frequency, and `em1data:*` total active/returned energy), input states (`input:*`) and flood sensor state (`flood:*` alarm, mute, alarm mode).
- Vitest test suite with V8 coverage and an enforced **90% minimum** for statements, branches, functions and lines (currently above 99%).
- Committed `pre-push` git hook (`.githooks/pre-push`) running lint, typecheck, coverage-gated tests and build, and a CI gate that runs the same coverage check.
- `docs/known-behaviors.md`: a growable field guide to Shelly Cloud quirks (transient `DEVICE_FAILED_COMMAND`, toggle latency and stale state, telemetry lag, `pick` prefixes, rate limits, deep-sleep devices).
- README section listing the hardware models verified live and those covered only by mocked tests, including the Shelly Plug S Gen3 switch and group control.

### Changed

- Release workflow now publishes release notes from this changelog (the section matching the tag), plus GitHub's auto-generated notes.
- README known-behavior notes moved into `docs/known-behaviors.md`.
