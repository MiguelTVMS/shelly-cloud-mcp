export interface ShellyConfig {
  readonly serverUrl: string;
  readonly authKey: string;
}

/**
 * Normalizes and validates a Shelly Cloud server URI.
 * Accepts hostnames with or without an https:// prefix, strips trailing slashes,
 * and rejects insecure protocols, credentials, query strings, or invalid hosts.
 */
export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error("SHELLY_CLOUD_SERVER must not be empty.");
  }

  let candidate = trimmed;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    if (!candidate.toLowerCase().startsWith("https://")) {
      throw new Error(
        "SHELLY_CLOUD_SERVER must use HTTPS (e.g. https://shelly-XX-eu.shelly.cloud).",
      );
    }
  } else {
    candidate = `https://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(
      `Invalid SHELLY_CLOUD_SERVER URL: "${trimmed}". Expected a host such as https://shelly-XX-eu.shelly.cloud.`,
    );
  }

  if (parsed.protocol !== "https:") {
    throw new Error("SHELLY_CLOUD_SERVER must use HTTPS.");
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("SHELLY_CLOUD_SERVER must not contain embedded credentials.");
  }
  if (parsed.search !== "" || parsed.hash !== "") {
    throw new Error("SHELLY_CLOUD_SERVER must not contain query parameters or fragments.");
  }
  if (
    parsed.hostname.length === 0 ||
    !parsed.hostname.includes(".") ||
    /\s/.test(parsed.hostname)
  ) {
    throw new Error(
      `Invalid SHELLY_CLOUD_SERVER hostname: "${parsed.hostname || trimmed}".`,
    );
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${normalizedPath}`;
}

/**
 * Redacts all raw and URL-encoded occurrences of a secret from text.
 */
export function redactSecret(text: string, secret: string): string {
  if (secret.length === 0 || text.length === 0) {
    return text;
  }
  let sanitized = text.split(secret).join("[REDACTED]");
  const encoded = encodeURIComponent(secret);
  if (encoded !== secret && encoded.length > 0) {
    sanitized = sanitized.split(encoded).join("[REDACTED]");
  }
  return sanitized;
}

/**
 * Loads and validates Shelly Cloud configuration from environment variables.
 */
export function loadConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): ShellyConfig {
  const rawServer = env["SHELLY_CLOUD_SERVER"] ?? "";
  const rawAuthKey = (env["SHELLY_CLOUD_AUTH_KEY"] ?? "").trim();

  if (rawServer.trim().length === 0) {
    throw new Error(
      "Missing SHELLY_CLOUD_SERVER environment variable. Find your Server URI in Shelly Smart Control under User Settings -> Authorization cloud key.",
    );
  }
  if (rawAuthKey.length === 0) {
    throw new Error(
      "Missing SHELLY_CLOUD_AUTH_KEY environment variable. Find your Authorization cloud key in Shelly Smart Control under User Settings -> Authorization cloud key.",
    );
  }

  return {
    serverUrl: normalizeServerUrl(rawServer),
    authKey: rawAuthKey,
  };
}
