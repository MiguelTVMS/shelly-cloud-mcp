import { describe, expect, it } from "vitest";
import { loadConfigFromEnv, normalizeServerUrl, redactSecret } from "../src/config.js";

describe("normalizeServerUrl edge cases", () => {
  it("rejects unparseable URLs", () => {
    expect(() => normalizeServerUrl("https://")).toThrow(/Invalid SHELLY_CLOUD_SERVER/);
    expect(() => normalizeServerUrl("exa mple.com")).toThrow(/Invalid SHELLY_CLOUD_SERVER/);
  });

  it("rejects fragments and whitespace-only input", () => {
    expect(() => normalizeServerUrl("https://shelly-1-eu.shelly.cloud#frag")).toThrow(/query parameters or fragments/);
    expect(() => normalizeServerUrl("   ")).toThrow(/must not be empty/);
  });

  it("rejects hosts without a dot", () => {
    expect(() => normalizeServerUrl("https://intranet")).toThrow(/Invalid SHELLY_CLOUD_SERVER hostname: "intranet"/);
  });

  it("accepts uppercase schemes and keeps non-root paths without trailing slashes", () => {
    expect(normalizeServerUrl("HTTPS://Shelly-1-EU.shelly.cloud/")).toBe("https://shelly-1-eu.shelly.cloud");
    expect(normalizeServerUrl("shelly.cloud/api/v1/")).toBe("https://shelly.cloud/api/v1");
  });

  it("rejects a bare http scheme regardless of case", () => {
    expect(() => normalizeServerUrl("HTTP://shelly.cloud")).toThrow(/HTTPS/);
  });
});

describe("redactSecret edge cases", () => {
  it("returns the text untouched for an empty secret or empty text", () => {
    expect(redactSecret("hello", "")).toBe("hello");
    expect(redactSecret("", "secret")).toBe("");
  });

  it("does not double-process secrets that URL-encode to themselves", () => {
    expect(redactSecret("a abc b abc", "abc")).toBe("a [REDACTED] b [REDACTED]");
  });
});

describe("loadConfigFromEnv edge cases", () => {
  it("defaults to process.env", () => {
    const previousServer = process.env["SHELLY_CLOUD_SERVER"];
    const previousKey = process.env["SHELLY_CLOUD_AUTH_KEY"];
    process.env["SHELLY_CLOUD_SERVER"] = "shelly-7-eu.shelly.cloud";
    process.env["SHELLY_CLOUD_AUTH_KEY"] = "from-process-env";
    try {
      expect(loadConfigFromEnv()).toEqual({ serverUrl: "https://shelly-7-eu.shelly.cloud", authKey: "from-process-env" });
    } finally {
      if (previousServer === undefined) delete process.env["SHELLY_CLOUD_SERVER"];
      else process.env["SHELLY_CLOUD_SERVER"] = previousServer;
      if (previousKey === undefined) delete process.env["SHELLY_CLOUD_AUTH_KEY"];
      else process.env["SHELLY_CLOUD_AUTH_KEY"] = previousKey;
    }
  });

  it("reports a missing server before a missing key", () => {
    expect(() => loadConfigFromEnv({})).toThrow(/Missing SHELLY_CLOUD_SERVER/);
    expect(() => loadConfigFromEnv({ SHELLY_CLOUD_SERVER: "   ", SHELLY_CLOUD_AUTH_KEY: "k" })).toThrow(/Missing SHELLY_CLOUD_SERVER/);
  });

  it("reports a missing or blank key", () => {
    expect(() => loadConfigFromEnv({ SHELLY_CLOUD_SERVER: "shelly.cloud" })).toThrow(/Missing SHELLY_CLOUD_AUTH_KEY/);
    expect(() => loadConfigFromEnv({ SHELLY_CLOUD_SERVER: "shelly.cloud", SHELLY_CLOUD_AUTH_KEY: "  " })).toThrow(/Missing SHELLY_CLOUD_AUTH_KEY/);
  });

  it("propagates URL validation errors", () => {
    expect(() => loadConfigFromEnv({ SHELLY_CLOUD_SERVER: "http://shelly.cloud", SHELLY_CLOUD_AUTH_KEY: "k" })).toThrow(/HTTPS/);
  });
});
