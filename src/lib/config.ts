import type { DebridServiceConfig, RuntimeConfig, UserConfig } from "../types.ts";
import { getService } from "./debrid/services.ts";

const DEFAULT_USER_CONFIG: UserConfig = {
  debridServices: [],
  hideUncached: false,
  bitmagnetTimeout: 30,
  bitmagnetSortField: "Seeders",
  bitmagnetSortDescending: true,
  bitmagnetSearchLimit: 30,
};

export function normalizeDebridServices(input: unknown): DebridServiceConfig[] {
  if (!Array.isArray(input)) return [];
  return input.reduce<DebridServiceConfig[]>((services, entry) => {
    if (!entry || typeof entry !== "object") return services;
    const record = entry as Record<string, unknown>;
    const service = getService(typeof record.service === "string" ? record.service : undefined);
    const apiKey = typeof record.apiKey === "string" ? record.apiKey.trim() : "";
    if (!service || !apiKey) return services;
    services.push({ service: service.id, apiKey });
    return services;
  }, []);
}

function parseNumber(value: unknown, fallback: number, min: number, max?: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < min) return fallback;
  if (max !== undefined && parsed > max) return fallback;
  return parsed;
}

export function normalizeConfig(input: unknown): UserConfig {
  const record = input && typeof input === "object" ? input as Record<string, unknown> : {};
  return {
    ...DEFAULT_USER_CONFIG,
    debridServices: normalizeDebridServices(record.debridServices),
    hideUncached: record.hideUncached === true || record.hideUncached === "on",
    bitmagnetTimeout: parseNumber(record.bitmagnetTimeout, DEFAULT_USER_CONFIG.bitmagnetTimeout, 5),
    bitmagnetSortField: typeof record.bitmagnetSortField === "string" && record.bitmagnetSortField
      ? record.bitmagnetSortField
      : DEFAULT_USER_CONFIG.bitmagnetSortField,
    bitmagnetSortDescending: typeof record.bitmagnetSortDescending === "boolean"
      ? record.bitmagnetSortDescending
      : record.bitmagnetSortDescending === undefined
        ? DEFAULT_USER_CONFIG.bitmagnetSortDescending
        : record.bitmagnetSortDescending === "on",
    bitmagnetSearchLimit: parseNumber(record.bitmagnetSearchLimit, DEFAULT_USER_CONFIG.bitmagnetSearchLimit, 1, 100),
  };
}

export function injectRuntimeEnvConfig(userConfig: UserConfig): RuntimeConfig {
  const bitmagnetUrl = Deno.env.get("BITMAGNET_URL") || "";
  return {
    ...userConfig,
    bitmagnetUrl,
    tmdbApiKey: Deno.env.get("TMDB_API_KEY") || undefined,
  };
}

export function getProviderLabel(debridServices: DebridServiceConfig[]): string {
  const labels = normalizeDebridServices(debridServices)
    .map((entry) => getService(entry.service)?.shortName)
    .filter((label): label is string => Boolean(label));
  if (labels.length <= 3) return labels.join("+");
  return `${labels.length} providers`;
}
