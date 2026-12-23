#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfigFromEnv, redactSecret } from "./config.js";
import { ShellyClient } from "./shelly-client.js";
import { createShellyMcpServer } from "./server.js";

async function main(): Promise<void> {
  const config = loadConfigFromEnv(process.env);
  const client = new ShellyClient({
    serverUrl: config.serverUrl,
    authKey: config.authKey,
  });

  const server = createShellyMcpServer(client);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error: unknown) => {
  const authKey = process.env["SHELLY_CLOUD_AUTH_KEY"] ?? "";
  const rawMessage = error instanceof Error ? error.message : String(error);
  const safeMessage = redactSecret(rawMessage, authKey);
  process.stderr.write(`shelly-cloud-mcp fatal error: ${safeMessage}\n`);
  process.exit(1);
});
