import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const transportInstances = vi.hoisted(() => [] as { started: boolean }[]);
const startFailure = vi.hoisted(() => ({ value: undefined as unknown }));

vi.mock("@modelcontextprotocol/sdk/server/stdio.js", () => ({
  StdioServerTransport: class {
    started = false;
    onclose?: () => void;
    onerror?: (error: Error) => void;
    onmessage?: (message: unknown) => void;
    constructor() {
      transportInstances.push(this);
    }
    async start(): Promise<void> {
      if (startFailure.value !== undefined) {
        throw startFailure.value;
      }
      this.started = true;
    }
    async send(): Promise<void> {
      return undefined;
    }
    async close(): Promise<void> {
      this.onclose?.();
    }
  },
}));

const SERVER_VAR = "SHELLY_CLOUD_SERVER";
const KEY_VAR = "SHELLY_CLOUD_AUTH_KEY";

describe("entrypoint (src/index.ts)", () => {
  let savedServer: string | undefined;
  let savedKey: string | undefined;

  beforeEach(() => {
    savedServer = process.env[SERVER_VAR];
    savedKey = process.env[KEY_VAR];
    transportInstances.length = 0;
    startFailure.value = undefined;
    vi.resetModules();
  });

  afterEach(() => {
    if (savedServer === undefined) delete process.env[SERVER_VAR];
    else process.env[SERVER_VAR] = savedServer;
    if (savedKey === undefined) delete process.env[KEY_VAR];
    else process.env[KEY_VAR] = savedKey;
    vi.restoreAllMocks();
  });

  it("builds the server from the environment and connects it to the stdio transport", async () => {
    process.env[SERVER_VAR] = "shelly-10-eu.shelly.cloud";
    process.env[KEY_VAR] = "entrypoint-test-key";
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await import("../src/index.js");
    await vi.waitFor(() => {
      expect(transportInstances).toHaveLength(1);
      expect(transportInstances[0]?.started).toBe(true);
    });

    expect(exit).not.toHaveBeenCalled();
    expect(stderr).not.toHaveBeenCalled();
  });

  it("prints a fatal error to stderr and exits with code 1 when configuration is missing", async () => {
    delete process.env[SERVER_VAR];
    delete process.env[KEY_VAR];
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await import("../src/index.js");
    await vi.waitFor(() => {
      expect(exit).toHaveBeenCalledWith(1);
    });

    const written = stderr.mock.calls.map((call) => String(call[0])).join("");
    expect(written).toMatch(/^shelly-cloud-mcp fatal error: Missing SHELLY_CLOUD_SERVER/);
    expect(transportInstances).toHaveLength(0);
  });

  it("redacts the auth key in fatal errors raised while connecting", async () => {
    process.env[SERVER_VAR] = "shelly-10-eu.shelly.cloud";
    process.env[KEY_VAR] = "entrypoint-test-key";
    startFailure.value = new Error("transport exploded near entrypoint-test-key");
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await import("../src/index.js");
    await vi.waitFor(() => {
      expect(exit).toHaveBeenCalledWith(1);
    });

    const written = stderr.mock.calls.map((call) => String(call[0])).join("");
    expect(written).toBe("shelly-cloud-mcp fatal error: transport exploded near [REDACTED]\n");
  });

  it("stringifies non-Error failures in fatal errors", async () => {
    process.env[SERVER_VAR] = "shelly-10-eu.shelly.cloud";
    process.env[KEY_VAR] = "entrypoint-test-key";
    startFailure.value = "plain failure";
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await import("../src/index.js");
    await vi.waitFor(() => {
      expect(exit).toHaveBeenCalledWith(1);
    });

    expect(stderr.mock.calls.map((call) => String(call[0])).join("")).toBe(
      "shelly-cloud-mcp fatal error: plain failure\n",
    );
  });
});
