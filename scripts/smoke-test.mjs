#!/usr/bin/env node
import { spawn } from "node:child_process";
import assert from "node:assert/strict";

const EXPECTED_TOOLS = [
  "shelly_list_devices",
  "shelly_get_device_status",
  "shelly_get_devices_status",
  "shelly_check_firmware_updates",
  "shelly_control_switch",
  "shelly_control_light",
  "shelly_control_cover",
  "shelly_control_group",
];

const proc = spawn(process.execPath, ["dist/index.js"], {
  env: {
    ...process.env,
    SHELLY_CLOUD_SERVER: "https://shelly-1-eu.shelly.cloud",
    SHELLY_CLOUD_AUTH_KEY: "dummy-smoke-test-key",
  },
  stdio: ["pipe", "pipe", "pipe"],
});

let stdout = "";
let stderr = "";
proc.stdout.on("data", (chunk) => {
  stdout += chunk.toString("utf8");
});
proc.stderr.on("data", (chunk) => {
  stderr += chunk.toString("utf8");
});

const requests = [
  {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "shelly-smoke-test", version: "1.0.0" },
    },
  },
  {
    jsonrpc: "2.0",
    method: "notifications/initialized",
  },
  {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/list",
    params: {},
  },
];

for (const req of requests) {
  proc.stdin.write(JSON.stringify(req) + "\n");
}
proc.stdin.end();

const exitCode = await new Promise((resolve) => {
  proc.on("close", resolve);
});

assert.equal(exitCode, 0, `Expected exit code 0, got ${exitCode}. stderr: ${stderr}`);
assert.equal(stderr, "", `Expected empty stderr, got: ${stderr}`);

const responses = stdout
  .trim()
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line));

const initResp = responses.find((r) => r.id === 1);
const toolsResp = responses.find((r) => r.id === 2);

assert.ok(initResp?.result?.serverInfo, "Missing initialize serverInfo");
assert.equal(initResp.result.serverInfo.name, "shelly-cloud-mcp");

const toolNames = (toolsResp?.result?.tools ?? []).map((t) => t.name);
assert.equal(toolNames.length, EXPECTED_TOOLS.length, "Unexpected tool count");
for (const expected of EXPECTED_TOOLS) {
  assert.ok(toolNames.includes(expected), `Missing expected tool: ${expected}`);
}

console.log(
  `Stdio MCP smoke test passed: ${initResp.result.serverInfo.name}@${initResp.result.serverInfo.version}, ${toolNames.length} tools verified.`,
);
