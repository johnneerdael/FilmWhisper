import type { DebridServiceConfig } from "../../types.ts";

export interface StremThruFile {
  id: number;
  index: number;
  name: string;
  path: string;
  size: number;
  url: string;
  ready: boolean;
}

export interface TorzItem {
  hash: string;
  status: string;
  isCached: boolean;
  isPending: boolean;
  isFailed: boolean;
  files: StremThruFile[];
}

export interface StremThruOptions {
  stremthruUrl?: string;
  fetchImpl?: typeof fetch;
  cache?: boolean;
  chunkSize?: number;
}

const PENDING_STATUSES = new Set(["queued", "downloading", "processing", "uploading"]);
const READY_STATUSES = new Set(["cached", "downloaded"]);
const FAILED_STATUSES = new Set(["failed", "invalid"]);
const DEFAULT_STREMTHRU_URL = "https://stremthrufortheweak.nhyira.dev";
const apiCache = new Map<string, { data: unknown; expiresAt: number }>();

export function getStremThruUrl(options: StremThruOptions = {}): string {
  return String(options.stremthruUrl || Deno.env.get("STREMTHRU_URL") || DEFAULT_STREMTHRU_URL).replace(/\/+$/, "");
}

function setCache(key: string, data: unknown, ttlMs: number): void {
  apiCache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

function getCache<T>(key: string): T | null {
  const item = apiCache.get(key);
  if (!item) return null;
  if (item.expiresAt <= Date.now()) {
    apiCache.delete(key);
    return null;
  }
  return item.data as T;
}

function buildHeaders(entry: DebridServiceConfig): Record<string, string> {
  return {
    "accept": "application/json",
    "content-type": "application/json",
    "X-StremThru-Store-Name": entry.service,
    "X-StremThru-Store-Authorization": `Bearer ${entry.apiKey}`,
    "User-Agent": "Filmwhisper/1.0",
  };
}

async function readJsonResponse(response: Response): Promise<unknown> {
  const data = await response.json().catch(() => ({}));
  if (response.status >= 400) {
    const error = new Error(`StremThru request failed with status ${response.status}`);
    (error as Error & { status?: number }).status = response.status;
    throw error;
  }
  return data;
}

function basename(path: string): string {
  return path.split("/").filter(Boolean).pop() || path || "Unknown";
}

export function normalizeStoreFile(file: Record<string, unknown> = {}): StremThruFile {
  const index = typeof file.index === "number" ? file.index : -1;
  const filePath = typeof file.path === "string" ? file.path : typeof file.name === "string" ? file.name : "Unknown";
  const link = typeof file.link === "string" ? file.link : "";
  return {
    id: index,
    index,
    name: typeof file.name === "string" ? file.name : basename(filePath),
    path: filePath,
    size: typeof file.size === "number" ? file.size : 0,
    url: link,
    ready: link.length > 0,
  };
}

export function mapTorzItem(item: Record<string, unknown> = {}): TorzItem {
  const status = String(item.status || "unknown").toLowerCase();
  const hash = String(item.hash || "").toLowerCase();
  const rawFiles = Array.isArray(item.files) ? item.files : [];
  return {
    hash,
    status,
    isCached: READY_STATUSES.has(status),
    isPending: PENDING_STATUSES.has(status),
    isFailed: FAILED_STATUSES.has(status),
    files: rawFiles.map((file) => normalizeStoreFile(file as Record<string, unknown>)),
  };
}

function serviceCacheKey(prefix: string, entry: DebridServiceConfig, extra: string): string {
  return `${prefix}:${entry.service}:${entry.apiKey.slice(0, 8)}:${extra}`;
}

export async function checkStoreTorz(
  hashes: string[],
  entry: DebridServiceConfig,
  options: StremThruOptions = {},
): Promise<Record<string, TorzItem>> {
  if (!hashes.length) return {};
  const useCache = options.cache !== false;
  const hashKey = [...hashes].sort().join(",");
  const cacheKey = serviceCacheKey("torz-check", entry, hashKey);
  const cached = useCache ? getCache<Record<string, TorzItem>>(cacheKey) : null;
  if (cached) return cached;

  const fetchImpl = options.fetchImpl || fetch;
  const results: Record<string, TorzItem> = {};
  const chunkSize = options.chunkSize || 500;

  try {
    for (let i = 0; i < hashes.length; i += chunkSize) {
      const chunk = hashes.slice(i, i + chunkSize);
      const url = `${getStremThruUrl(options)}/v0/store/torz/check?hash=${chunk.join(",")}`;
      const data = await readJsonResponse(await fetchImpl(url, {
        method: "GET",
        headers: buildHeaders(entry),
      })) as { data?: { items?: Record<string, unknown>[] } };

      for (const item of data.data?.items || []) {
        const mapped = mapTorzItem(item);
        if (mapped.hash) results[mapped.hash] = mapped;
      }
    }
    if (useCache) setCache(cacheKey, results, 60_000);
    return results;
  } catch (error) {
    console.error(`[StremThru ${entry.service} Check Error] ${error instanceof Error ? error.message : error}`);
    if (useCache) setCache(cacheKey, {}, 10_000);
    return {};
  }
}

export async function addStoreTorz(
  magnet: string,
  entry: DebridServiceConfig,
  options: StremThruOptions = {},
): Promise<TorzItem> {
  const fetchImpl = options.fetchImpl || fetch;
  const data = await readJsonResponse(await fetchImpl(`${getStremThruUrl(options)}/v0/store/torz`, {
    method: "POST",
    headers: buildHeaders(entry),
    body: JSON.stringify({ link: magnet }),
  })) as { data?: Record<string, unknown> };
  return mapTorzItem(data.data || {});
}

export async function generateStoreLink(
  link: string,
  entry: DebridServiceConfig,
  options: StremThruOptions = {},
): Promise<string> {
  const fetchImpl = options.fetchImpl || fetch;
  const data = await readJsonResponse(await fetchImpl(`${getStremThruUrl(options)}/v0/store/torz/link/generate`, {
    method: "POST",
    headers: buildHeaders(entry),
    body: JSON.stringify({ link }),
  })) as { data?: { link?: string } };
  return data.data?.link || "";
}

export async function getUserHash(entry: DebridServiceConfig): Promise<string> {
  const bytes = new TextEncoder().encode(`${entry.service}:${entry.apiKey}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
