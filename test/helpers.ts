import { vi } from "vitest";
import { ShellyClient } from "../src/shelly-client.js";
import type { FetchLike } from "../src/shelly-client.js";

export const SECRET_KEY = "unit-test-secret-key-987";
export const SERVER_URL = "https://shelly-10-eu.shelly.cloud";

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

export interface RecordedCall {
  readonly url: string;
  readonly method: string | undefined;
  readonly headers: Record<string, string>;
  readonly body: unknown;
  readonly rawBody: string;
}

export interface TestClient {
  readonly client: ShellyClient;
  readonly fetchFn: ReturnType<typeof vi.fn<FetchLike>>;
  readonly sleeps: number[];
  readonly calls: RecordedCall[];
}

/**
 * Builds a ShellyClient with a mocked fetch that returns the provided responses in order
 * (the last response is reused when the queue runs out) and records every request.
 */
export function makeTestClient(
  responses: readonly (Response | (() => Response | Promise<Response>))[] | ((url: string, init: RequestInit | undefined) => Response | Promise<Response>),
  options: { maxRetries?: number; baseRetryDelayMs?: number } = {},
): TestClient {
  const sleeps: number[] = [];
  const calls: RecordedCall[] = [];
  let index = 0;
  const fetchFn = vi.fn<FetchLike>(async (input, init) => {
    const url = String(input);
    const rawBody = typeof init?.body === "string" ? init.body : "";
    let body: unknown;
    try {
      body = rawBody.length > 0 ? JSON.parse(rawBody) : undefined;
    } catch {
      body = rawBody;
    }
    calls.push({
      url,
      method: init?.method,
      headers: (init?.headers ?? {}) as Record<string, string>,
      body,
      rawBody,
    });
    if (typeof responses === "function") {
      return responses(url, init);
    }
    const next = responses[Math.min(index, responses.length - 1)];
    index += 1;
    if (next === undefined) {
      throw new Error("no mocked response configured");
    }
    return typeof next === "function" ? next() : next.clone();
  });
  const client = new ShellyClient({
    serverUrl: SERVER_URL,
    authKey: SECRET_KEY,
    minIntervalMs: 0,
    baseRetryDelayMs: options.baseRetryDelayMs ?? 100,
    maxRetries: options.maxRetries ?? 2,
    fetchFn,
    sleepFn: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { client, fetchFn, sleeps, calls };
}
