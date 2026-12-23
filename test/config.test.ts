import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  loadConfigFromEnv,
  normalizeServerUrl,
  redactSecret,
} from "../src/config.js";

describe("normalizeServerUrl", () => {
  it("normalizes hostnames with and without https:// and strips trailing slashes", () => {
    assert.equal(
      normalizeServerUrl("shelly-42-eu.shelly.cloud"),
      "https://shelly-42-eu.shelly.cloud",
    );
    assert.equal(
      normalizeServerUrl("  https://shelly-42-eu.shelly.cloud///  "),
      "https://shelly-42-eu.shelly.cloud",
    );
    assert.equal(
      normalizeServerUrl("https://shelly-42-eu.shelly.cloud:6022/api/"),
      "https://shelly-42-eu.shelly.cloud:6022/api",
    );
  });

  it("rejects empty, non-HTTPS, credentialed, or malformed URLs", () => {
    assert.throws(() => normalizeServerUrl(""), /must not be empty/i);
    assert.throws(() => normalizeServerUrl("http://shelly-42-eu.shelly.cloud"), /HTTPS/i);
    assert.throws(() => normalizeServerUrl("ftp://shelly-42-eu.shelly.cloud"), /HTTPS/i);
    assert.throws(
      () => normalizeServerUrl("https://user:pass@shelly-42-eu.shelly.cloud"),
      /credentials/i,
    );
    assert.throws(
      () => normalizeServerUrl("https://shelly-42-eu.shelly.cloud?foo=1"),
      /query/i,
    );
    assert.throws(() => normalizeServerUrl("localhost"), /hostname/i);
  });
});

describe("redactSecret", () => {
  it("redacts both raw and URL-encoded occurrences of a secret", () => {
    const secret = "abc+123/xyz=999";
    const encoded = encodeURIComponent(secret);
    const input = `GET https://shelly.cloud?auth_key=${encoded} failed with ${secret}`;
    const output = redactSecret(input, secret);
    assert.equal(output.includes(secret), false);
    assert.equal(output.includes(encoded), false);
    assert.equal(
      output,
      "GET https://shelly.cloud?auth_key=[REDACTED] failed with [REDACTED]",
    );
  });
});

describe("loadConfigFromEnv", () => {
  it("loads and normalizes config from environment variables", () => {
    const cfg = loadConfigFromEnv({
      SHELLY_CLOUD_SERVER: "shelly-99-eu.shelly.cloud/",
      SHELLY_CLOUD_AUTH_KEY: "  super-secret-key  ",
    });
    assert.deepEqual(cfg, {
      serverUrl: "https://shelly-99-eu.shelly.cloud",
      authKey: "super-secret-key",
    });
  });

  it("throws clear errors when env vars are missing", () => {
    assert.throws(() => loadConfigFromEnv({}), /SHELLY_CLOUD_SERVER/);
    assert.throws(
      () => loadConfigFromEnv({ SHELLY_CLOUD_SERVER: "shelly-99-eu.shelly.cloud" }),
      /SHELLY_CLOUD_AUTH_KEY/,
    );
  });
});
