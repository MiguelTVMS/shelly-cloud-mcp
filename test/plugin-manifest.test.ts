import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN_MANIFEST_PATH = join(REPO_ROOT, ".cursor-plugin", "plugin.json");
const MCP_CONFIG_PATH = join(REPO_ROOT, "mcp.json");
const LOGO_PATH = join(REPO_ROOT, "assets", "logo.svg");
const SKILL_PATH = join(REPO_ROOT, "skills", "shelly-cloud", "SKILL.md");
const PLACEHOLDER_PATTERN = /\$\{([A-Z][A-Z0-9_]*)\}/g;
const KEBAB_CASE_PATTERN = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const ALLOWED_SCHEMA_KEYWORDS = new Set([
  "type",
  "title",
  "description",
  "default",
  "enum",
  "const",
  "properties",
  "required",
  "items",
]);

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8")) as unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collectPlaceholders(value: unknown, found: Set<string> = new Set()): Set<string> {
  if (typeof value === "string") {
    for (const match of value.matchAll(PLACEHOLDER_PATTERN)) {
      const name = match[1];
      if (name !== undefined) {
        found.add(name);
      }
    }
    return found;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectPlaceholders(item, found);
    }
    return found;
  }
  if (isRecord(value)) {
    for (const nested of Object.values(value)) {
      collectPlaceholders(nested, found);
    }
  }
  return found;
}

function collectSchemaKeywords(value: unknown, found: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectSchemaKeywords(item, found);
    }
    return found;
  }
  if (!isRecord(value)) {
    return found;
  }
  for (const [key, nested] of Object.entries(value)) {
    found.add(key);
    if (key === "properties" && isRecord(nested)) {
      for (const propertySchema of Object.values(nested)) {
        collectSchemaKeywords(propertySchema, found);
      }
      continue;
    }
    if (key === "items") {
      collectSchemaKeywords(nested, found);
    }
  }
  return found;
}

function isSafeRelativePath(pathValue: string): boolean {
  if (pathValue.length === 0 || isAbsolute(pathValue) || pathValue.includes("\\")) {
    return false;
  }
  const normalized = normalize(pathValue);
  return !normalized.startsWith("..") && !normalized.split(/[\\/]/).includes("..");
}

describe("plugin manifest integrity", () => {
  it("parses plugin.json and mcp.json as valid JSON objects", () => {
    const plugin = readJson(PLUGIN_MANIFEST_PATH);
    const mcp = readJson(MCP_CONFIG_PATH);
    expect(isRecord(plugin)).toBe(true);
    expect(isRecord(mcp)).toBe(true);
  });

  it("keeps a lowercase kebab-case plugin name, a relative logo path, and a set author name", () => {
    const plugin = readJson(PLUGIN_MANIFEST_PATH);
    expect(isRecord(plugin)).toBe(true);
    if (!isRecord(plugin)) {
      return;
    }

    expect(plugin["name"]).toBe("shelly-cloud");
    expect(typeof plugin["name"] === "string" && KEBAB_CASE_PATTERN.test(plugin["name"])).toBe(true);

    const author = plugin["author"];
    expect(isRecord(author)).toBe(true);
    if (!isRecord(author)) {
      return;
    }
    expect(typeof author["name"]).toBe("string");
    expect(String(author["name"]).trim().length).toBeGreaterThan(0);
    expect(author["name"]).toBe("João Miguel Marques Silva");
    expect(author["url"]).toBe("https://github.com/MiguelTVMS");

    expect(plugin["logo"]).toBe("assets/logo.svg");
    expect(typeof plugin["logo"] === "string" && isSafeRelativePath(plugin["logo"])).toBe(true);
    expect(existsSync(LOGO_PATH)).toBe(true);

    const description = plugin["description"];
    expect(typeof description).toBe("string");
    expect(String(description)).toMatch(/unofficial/i);
    expect(String(description)).toMatch(/not affiliated/i);
  });

  it("declares every mcp.json ${VAR} placeholder in plugin.json variables.properties", () => {
    const plugin = readJson(PLUGIN_MANIFEST_PATH);
    const mcp = readJson(MCP_CONFIG_PATH);
    expect(isRecord(plugin)).toBe(true);
    expect(isRecord(mcp)).toBe(true);
    if (!isRecord(plugin) || !isRecord(mcp)) {
      return;
    }

    const placeholders = [...collectPlaceholders(mcp)].sort();
    expect(placeholders).toEqual(["SHELLY_CLOUD_AUTH_KEY", "SHELLY_CLOUD_SERVER"]);

    const variables = plugin["variables"];
    expect(isRecord(variables)).toBe(true);
    if (!isRecord(variables)) {
      return;
    }
    expect(variables["type"]).toBe("object");
    expect(isRecord(variables["properties"])).toBe(true);
    expect(Array.isArray(variables["required"])).toBe(true);
    if (!isRecord(variables["properties"]) || !Array.isArray(variables["required"])) {
      return;
    }

    for (const name of placeholders) {
      expect(Object.hasOwn(variables["properties"], name)).toBe(true);
      expect(variables["required"]).toContain(name);
      const property = variables["properties"][name];
      expect(isRecord(property)).toBe(true);
      if (!isRecord(property)) {
        continue;
      }
      expect(property["type"]).toBe("string");
      expect(typeof property["title"]).toBe("string");
      expect(String(property["title"]).trim().length).toBeGreaterThan(0);
      expect(typeof property["description"]).toBe("string");
      expect(String(property["description"]).trim().length).toBeGreaterThan(0);
      expect(property).not.toHaveProperty("default");
    }

    const schemaKeywords = collectSchemaKeywords(variables);
    for (const keyword of schemaKeywords) {
      if (keyword === "SHELLY_CLOUD_SERVER" || keyword === "SHELLY_CLOUD_AUTH_KEY") {
        continue;
      }
      expect(ALLOWED_SCHEMA_KEYWORDS.has(keyword)).toBe(true);
    }
  });

  it("ships a square 512x512 SVG logo on a background plate and a valid skill frontmatter", () => {
    expect(existsSync(LOGO_PATH)).toBe(true);
    const logo = readFileSync(LOGO_PATH, "utf8");
    expect(logo).toMatch(/<svg\b[^>]*\bviewBox="0 0 512 512"/);
    expect(logo).toMatch(/\bwidth="512"/);
    expect(logo).toMatch(/\bheight="512"/);
    expect(logo).toMatch(/<rect\b[^>]*\bwidth="512"[^>]*\bheight="512"/);

    const skill = readFileSync(SKILL_PATH, "utf8");
    const frontmatter = skill.match(/^---\n([\s\S]*?)\n---\n/);
    expect(frontmatter).not.toBeNull();
    const yaml = frontmatter?.[1] ?? "";
    const name = yaml.match(/^name:\s*(.+)$/m)?.[1]?.trim();
    const description = yaml.match(/^description:\s*(.+)$/m)?.[1]?.trim();
    expect(name).toBe("shelly-cloud");
    expect(name !== undefined && KEBAB_CASE_PATTERN.test(name)).toBe(true);
    expect(description !== undefined && description.length > 0).toBe(true);
  });
});
